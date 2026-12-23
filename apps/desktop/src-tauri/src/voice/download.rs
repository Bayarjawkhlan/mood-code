use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use reqwest::StatusCode;
use reqwest::header::{CONTENT_RANGE, RANGE};
use serde::Serialize;
use sha2::{Digest, Sha256};
use sysinfo::{DiskRefreshKind, Disks};
use tokio::fs::{File, OpenOptions};
use tokio::io::AsyncWriteExt;
use tokio::sync::watch;

use super::models::{ModelFile, ModelSpec, model_dir, total_size};
use crate::error::{AppError, AppResult};

pub const RETRY_WAITS: [Duration; 3] = [
    Duration::from_secs(2),
    Duration::from_secs(6),
    Duration::from_secs(15),
];
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const READ_TIMEOUT: Duration = Duration::from_secs(30);
const REPORT_EVERY: Duration = Duration::from_millis(100);
// A connection that got this far counts as working, so the next drop starts the waits over.
const PROGRESS_STEP: u64 = 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum DownloadPhase {
    Downloading,
    Retrying,
    Checking,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum DownloadFailure {
    Connection,
    Server { status: u16 },
    Checksum,
    DiskFull { needed: u64, free: u64 },
    Storage { reason: String },
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum VoiceDownload {
    #[default]
    Idle,
    Running {
        model: &'static str,
        downloaded: u64,
        total: u64,
        phase: DownloadPhase,
    },
    Failed {
        model: &'static str,
        failure: DownloadFailure,
    },
}

#[derive(Default)]
struct Slot {
    status: VoiceDownload,
    cancel: Option<watch::Sender<bool>>,
}

#[derive(Default)]
pub struct Downloads(Mutex<Slot>);

impl Downloads {
    fn slot(&self) -> std::sync::MutexGuard<'_, Slot> {
        self.0
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    pub fn status(&self) -> VoiceDownload {
        self.slot().status.clone()
    }

    pub fn is_running(&self, id: &str) -> bool {
        matches!(self.slot().status, VoiceDownload::Running { model, .. } if model == id)
    }

    // None means this model is already on its way, so the caller only has to follow it.
    pub fn begin(&self, spec: &ModelSpec) -> AppResult<Option<watch::Receiver<bool>>> {
        let mut slot = self.slot();
        if let VoiceDownload::Running { model, .. } = slot.status {
            return if model == spec.id {
                Ok(None)
            } else {
                Err(AppError::msg(
                    "Another speech model is downloading. Wait for it to finish or cancel it.",
                ))
            };
        }
        let (sender, receiver) = watch::channel(false);
        slot.cancel = Some(sender);
        slot.status = VoiceDownload::Running {
            model: spec.id,
            downloaded: 0,
            total: total_size(spec),
            phase: DownloadPhase::Downloading,
        };
        Ok(Some(receiver))
    }

    pub fn set(&self, status: VoiceDownload) {
        let mut slot = self.slot();
        if !matches!(status, VoiceDownload::Running { .. }) {
            slot.cancel = None;
        }
        slot.status = status;
    }

    // Stops a running download, which reports Idle itself once its file is closed, or clears a failed one.
    pub fn cancel(&self) {
        let mut slot = self.slot();
        if let Some(cancel) = &slot.cancel {
            let _ = cancel.send(true);
        } else {
            slot.status = VoiceDownload::Idle;
        }
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum Stop {
    Cancelled,
    Failed(DownloadFailure),
}

impl From<std::io::Error> for Stop {
    fn from(error: std::io::Error) -> Self {
        Self::Failed(match error.kind() {
            ErrorKind::StorageFull => DownloadFailure::DiskFull { needed: 0, free: 0 },
            _ => DownloadFailure::Storage {
                reason: error.to_string(),
            },
        })
    }
}

enum Interrupted {
    Retry(DownloadFailure),
    Stop(Stop),
}

impl From<std::io::Error> for Interrupted {
    fn from(error: std::io::Error) -> Self {
        Self::Stop(error.into())
    }
}

pub fn client() -> reqwest::Result<reqwest::Client> {
    reqwest::Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(READ_TIMEOUT)
        .build()
}

pub fn free_space(path: &Path) -> Option<u64> {
    let path = std::fs::canonicalize(path).ok()?;
    let disks =
        Disks::new_with_refreshed_list_specifics(DiskRefreshKind::nothing().with_storage()).ok()?;
    disks
        .iter()
        .filter(|disk| path.starts_with(disk.mount_point()))
        .max_by_key(|disk| disk.mount_point().as_os_str().len())
        .map(sysinfo::Disk::available_space)
}

fn hidden(path: &Path, extension: &str) -> PathBuf {
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    path.with_file_name(format!(".{name}.{extension}"))
}

pub fn part_path(path: &Path) -> PathBuf {
    hidden(path, "part")
}

pub fn checked_path(path: &Path) -> PathBuf {
    hidden(path, "sha256")
}

fn size_of(path: &Path) -> Option<u64> {
    std::fs::metadata(path).ok().map(|metadata| metadata.len())
}

pub fn partial_size(models: &Path, spec: &ModelSpec) -> u64 {
    let dir = model_dir(models, spec);
    spec.files
        .iter()
        .map(|file| {
            let path = dir.join(file.name);
            if size_of(&path) == Some(file.size) {
                return file.size;
            }
            size_of(&part_path(&path)).map_or(0, |size| size.min(file.size))
        })
        .sum()
}

fn hash_matches(path: &Path, file: &ModelFile) -> std::io::Result<bool> {
    let mut hasher = Sha256::new();
    let mut source = std::fs::File::open(path)?;
    let mut buffer = vec![0u8; 1024 * 1024];
    loop {
        let read = std::io::Read::read(&mut source, &mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(to_hex(&hasher.finalize()) == file.sha256)
}

fn to_hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

// Hashes a file once and remembers it beside the file. False means the file is damaged.
pub fn is_checked(path: &Path, file: &ModelFile) -> std::io::Result<bool> {
    let marker = checked_path(path);
    if std::fs::read_to_string(&marker).is_ok_and(|hash| hash == file.sha256) {
        return Ok(true);
    }
    let matches = hash_matches(path, file)?;
    if matches {
        remember_checked(path, file);
    }
    Ok(matches)
}

// A marker that can't be written only means the file is hashed again next time.
fn remember_checked(path: &Path, file: &ModelFile) {
    let _ = std::fs::write(checked_path(path), file.sha256);
}

async fn hashed(
    task: impl FnOnce() -> std::io::Result<bool> + Send + 'static,
    cancel: &mut watch::Receiver<bool>,
) -> Result<bool, Stop> {
    tokio::select! {
        biased;
        () = cancelled(cancel) => Err(Stop::Cancelled),
        matches = tokio::task::spawn_blocking(task) => {
            Ok(matches.map_err(std::io::Error::other)??)
        }
    }
}

async fn remove_if_there(path: &Path) -> std::io::Result<()> {
    match tokio::fs::remove_file(path).await {
        Err(error) if error.kind() != ErrorKind::NotFound => Err(error),
        _ => Ok(()),
    }
}

async fn cancelled(cancel: &mut watch::Receiver<bool>) {
    if cancel.wait_for(|is_cancelled| *is_cancelled).await.is_err() {
        std::future::pending::<()>().await;
    }
}

fn is_temporary(status: StatusCode) -> bool {
    status.is_server_error()
        || status == StatusCode::TOO_MANY_REQUESTS
        || status == StatusCode::REQUEST_TIMEOUT
        || status == StatusCode::RANGE_NOT_SATISFIABLE
}

// `bytes 100-199/200` as (100, 200).
fn content_range(response: &reqwest::Response) -> Option<(u64, u64)> {
    let value = response.headers().get(CONTENT_RANGE)?.to_str().ok()?;
    let (range, total) = value.strip_prefix("bytes ")?.split_once('/')?;
    let (start, _) = range.split_once('-')?;
    Some((start.parse().ok()?, total.parse().ok()?))
}

pub struct Downloader<'a> {
    pub client: reqwest::Client,
    pub models: &'a Path,
    pub spec: &'static ModelSpec,
    pub waits: &'a [Duration],
    pub free_space: fn(&Path) -> Option<u64>,
    pub report: &'a (dyn Fn(u64, DownloadPhase) + Send + Sync),
}

impl Downloader<'_> {
    pub async fn run(&self, cancel: &mut watch::Receiver<bool>) -> Result<(), Stop> {
        let result = self.fetch_all(cancel).await;
        // The disk filled up under the download, so say how much is missing now.
        if let Err(Stop::Failed(DownloadFailure::DiskFull { needed: 0, .. })) = result {
            return Err(Stop::Failed(self.disk_full()));
        }
        result
    }

    fn missing(&self) -> u64 {
        total_size(self.spec).saturating_sub(partial_size(self.models, self.spec))
    }

    fn disk_full(&self) -> DownloadFailure {
        DownloadFailure::DiskFull {
            needed: self.missing(),
            free: (self.free_space)(self.models).unwrap_or(0),
        }
    }

    async fn fetch_all(&self, cancel: &mut watch::Receiver<bool>) -> Result<(), Stop> {
        let dir = model_dir(self.models, self.spec);
        tokio::fs::create_dir_all(&dir).await?;
        let mut done = 0;
        let mut wanted = Vec::new();
        for file in self.spec.files {
            let path = dir.join(file.name);
            if size_of(&path) == Some(file.size) {
                (self.report)(done, DownloadPhase::Checking);
                let target = path.clone();
                if hashed(move || is_checked(&target, file), cancel).await? {
                    done += file.size;
                    continue;
                }
                remove_if_there(&path).await?;
            }
            wanted.push(file);
        }
        if (self.free_space)(self.models).is_some_and(|free| free < self.missing()) {
            return Err(Stop::Failed(self.disk_full()));
        }
        for file in wanted {
            self.fetch(&dir.join(file.name), file, done, cancel).await?;
            done += file.size;
        }
        Ok(())
    }

    async fn fetch(
        &self,
        path: &Path,
        file: &'static ModelFile,
        done: u64,
        cancel: &mut watch::Receiver<bool>,
    ) -> Result<(), Stop> {
        let part = part_path(path);
        let mut furthest = size_of(&part).unwrap_or(0);
        let mut waits = self.waits.iter();
        while size_of(&part) != Some(file.size) {
            let failure = match self.stream(&part, file, done, cancel).await {
                Ok(()) => break,
                Err(Interrupted::Stop(stop)) => {
                    if stop == Stop::Failed(DownloadFailure::Checksum) {
                        remove_if_there(&part).await?;
                    }
                    return Err(stop);
                }
                Err(Interrupted::Retry(failure)) => failure,
            };
            let reached = size_of(&part).unwrap_or(0);
            // Measured from the furthest point, so a server that always starts over can't retry forever.
            if reached >= furthest + PROGRESS_STEP {
                furthest = reached;
                waits = self.waits.iter();
            }
            let Some(wait) = waits.next() else {
                return Err(Stop::Failed(failure));
            };
            (self.report)(done + reached, DownloadPhase::Retrying);
            tokio::select! {
                biased;
                () = cancelled(cancel) => return Err(Stop::Cancelled),
                () = tokio::time::sleep(*wait) => {}
            }
        }
        (self.report)(done + file.size, DownloadPhase::Checking);
        let target = part.clone();
        if !hashed(move || hash_matches(&target, file), cancel).await? {
            remove_if_there(&part).await?;
            return Err(Stop::Failed(DownloadFailure::Checksum));
        }
        tokio::fs::rename(&part, path).await?;
        remember_checked(path, file);
        Ok(())
    }

    async fn stream(
        &self,
        part: &Path,
        file: &ModelFile,
        done: u64,
        cancel: &mut watch::Receiver<bool>,
    ) -> Result<(), Interrupted> {
        let dropped = || Interrupted::Retry(DownloadFailure::Connection);
        let mut have = size_of(part).unwrap_or(0);
        if have > file.size {
            remove_if_there(part).await?;
            have = 0;
        }
        (self.report)(done + have, DownloadPhase::Downloading);
        let mut request = self.client.get(file.url);
        if have > 0 {
            request = request.header(RANGE, format!("bytes={have}-"));
        }
        let mut response = tokio::select! {
            biased;
            () = cancelled(cancel) => return Err(Interrupted::Stop(Stop::Cancelled)),
            response = request.send() => response.map_err(|_| dropped())?,
        };
        let status = response.status();
        // A proxy or a sign-in page can answer in place of the server, so the partial file stays as it is.
        let not_the_model = || {
            Interrupted::Stop(Stop::Failed(DownloadFailure::Server {
                status: status.as_u16(),
            }))
        };
        let mut out = if status == StatusCode::PARTIAL_CONTENT {
            match content_range(&response) {
                Some((start, total)) if start == have && total == file.size => {}
                Some((_, total)) if total != file.size => return Err(not_the_model()),
                None => return Err(not_the_model()),
                Some(_) => {
                    remove_if_there(part).await?;
                    return Err(dropped());
                }
            }
            OpenOptions::new()
                .create(true)
                .append(true)
                .open(part)
                .await?
        } else if status == StatusCode::OK {
            if response.content_length() != Some(file.size) {
                return Err(not_the_model());
            }
            have = 0;
            File::create(part).await?
        } else {
            if status == StatusCode::RANGE_NOT_SATISFIABLE {
                remove_if_there(part).await?;
            }
            let failure = DownloadFailure::Server {
                status: status.as_u16(),
            };
            return Err(if is_temporary(status) {
                Interrupted::Retry(failure)
            } else {
                Interrupted::Stop(Stop::Failed(failure))
            });
        };
        let mut reported = Instant::now();
        let ended = loop {
            let chunk = tokio::select! {
                biased;
                () = cancelled(cancel) => break Err(Interrupted::Stop(Stop::Cancelled)),
                chunk = response.chunk() => chunk,
            };
            match chunk {
                Ok(Some(chunk)) => {
                    have += chunk.len() as u64;
                    if have > file.size {
                        break Err(Interrupted::Stop(Stop::Failed(DownloadFailure::Checksum)));
                    }
                    out.write_all(&chunk).await?;
                    if reported.elapsed() >= REPORT_EVERY {
                        reported = Instant::now();
                        (self.report)(done + have, DownloadPhase::Downloading);
                    }
                }
                Ok(None) if have == file.size => break Ok(()),
                Ok(None) | Err(_) => break Err(dropped()),
            }
        };
        // tokio writes in the background: without this, a resume could measure the file before its last chunk lands.
        out.flush().await?;
        if ended.is_ok() {
            out.sync_all().await?;
        }
        ended
    }
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use tokio::io::AsyncReadExt;
    use tokio::net::TcpListener;

    use super::super::models::Engine;
    use super::*;

    #[derive(Clone, Copy)]
    enum Answer {
        Ranged { drop_after: Option<usize> },
        Whole { drop_after: Option<usize> },
        Status(u16),
        Page { has_length: bool },
        Stall { after: usize },
    }

    const FULL: Answer = Answer::Ranged { drop_after: None };
    const NO_WAITS: [Duration; 3] = [Duration::ZERO; 3];

    struct Fixture {
        dir: tempfile::TempDir,
        spec: &'static ModelSpec,
        ranges: Arc<Mutex<Vec<Option<usize>>>>,
        body: Vec<u8>,
    }

    impl Fixture {
        // One answer per connection; the last one repeats.
        async fn new(answers: Vec<Answer>) -> Self {
            let body: Vec<u8> = (0..300_000u32).map(|index| (index % 251) as u8).collect();
            let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
            let port = listener.local_addr().unwrap().port();
            let ranges = Arc::new(Mutex::new(Vec::new()));
            tokio::spawn(serve(listener, answers, body.clone(), Arc::clone(&ranges)));
            let file = ModelFile {
                name: "model.bin",
                url: Box::leak(format!("http://127.0.0.1:{port}/model.bin").into_boxed_str()),
                sha256: Box::leak(to_hex(&Sha256::digest(&body)).into_boxed_str()),
                size: body.len() as u64,
            };
            let spec = Box::leak(Box::new(ModelSpec {
                id: "test",
                engine: Engine::Whisper,
                folder: None,
                files: Box::leak(vec![file].into_boxed_slice()),
                languages: None,
            }));
            Self {
                dir: tempfile::tempdir().unwrap(),
                spec,
                ranges,
                body,
            }
        }

        fn path(&self) -> PathBuf {
            self.dir.path().join("model.bin")
        }

        fn downloader<'a>(
            &'a self,
            report: &'a (dyn Fn(u64, DownloadPhase) + Send + Sync),
        ) -> Downloader<'a> {
            Downloader {
                client: reqwest::Client::builder().no_proxy().build().unwrap(),
                models: self.dir.path(),
                spec: self.spec,
                waits: &NO_WAITS,
                free_space: |_| None,
                report,
            }
        }

        async fn run(&self) -> Result<(), Stop> {
            let (_sender, mut cancel) = watch::channel(false);
            self.downloader(&|_, _| {}).run(&mut cancel).await
        }

        fn ranges(&self) -> Vec<Option<usize>> {
            self.ranges.lock().unwrap().clone()
        }

        fn assert_installed(&self) {
            assert!(std::fs::read(self.path()).unwrap() == self.body);
            assert!(!part_path(&self.path()).exists());
            assert!(checked_path(&self.path()).exists());
        }
    }

    async fn serve(
        listener: TcpListener,
        answers: Vec<Answer>,
        body: Vec<u8>,
        ranges: Arc<Mutex<Vec<Option<usize>>>>,
    ) {
        let mut answers = answers.into_iter();
        let mut answer = FULL;
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut head = Vec::new();
            while !head.ends_with(b"\r\n\r\n") {
                head.push(socket.read_u8().await.unwrap());
            }
            let head = String::from_utf8(head).unwrap().to_ascii_lowercase();
            let range = head
                .split_once("range: bytes=")
                .and_then(|(_, rest)| rest.split_once('-'))
                .map(|(start, _)| start.parse::<usize>().unwrap());
            ranges.lock().unwrap().push(range);
            answer = answers.next().unwrap_or(answer);
            let size = body.len();
            let (start, drop_after, stalls) = match answer {
                Answer::Ranged { drop_after } => (range.unwrap_or(0), drop_after, false),
                Answer::Whole { drop_after } => (0, drop_after, false),
                Answer::Stall { after } => (range.unwrap_or(0), Some(after), true),
                Answer::Page { has_length } => {
                    let length = if has_length {
                        "content-length: 7\r\n"
                    } else {
                        ""
                    };
                    let page =
                        format!("HTTP/1.1 200 OK\r\n{length}connection: close\r\n\r\nblocked");
                    socket.write_all(page.as_bytes()).await.unwrap();
                    continue;
                }
                Answer::Status(status) => {
                    let head = format!(
                        "HTTP/1.1 {status} X\r\ncontent-length: 0\r\nconnection: close\r\n\r\n"
                    );
                    socket.write_all(head.as_bytes()).await.unwrap();
                    continue;
                }
            };
            let status = if start > 0 {
                format!(
                    "206 Partial Content\r\ncontent-range: bytes {start}-{}/{size}",
                    size - 1
                )
            } else {
                "200 OK".to_owned()
            };
            let head = format!(
                "HTTP/1.1 {status}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                size - start
            );
            socket.write_all(head.as_bytes()).await.unwrap();
            let end = drop_after.map_or(size, |count| (start + count).min(size));
            let _ = socket.write_all(&body[start..end]).await;
            if stalls {
                tokio::time::sleep(Duration::from_secs(60)).await;
            }
        }
    }

    #[tokio::test]
    async fn a_dropped_connection_continues_where_it_stopped() {
        let fixture = Fixture::new(vec![
            Answer::Ranged {
                drop_after: Some(100_000),
            },
            FULL,
        ])
        .await;
        fixture.run().await.unwrap();
        fixture.assert_installed();
        assert_eq!(fixture.ranges(), vec![None, Some(100_000)]);
    }

    #[tokio::test]
    async fn a_partial_file_left_by_a_quit_is_continued() {
        let fixture = Fixture::new(vec![FULL]).await;
        std::fs::write(part_path(&fixture.path()), &fixture.body[..40_000]).unwrap();
        fixture.run().await.unwrap();
        fixture.assert_installed();
        assert_eq!(fixture.ranges(), vec![Some(40_000)]);
    }

    #[tokio::test]
    async fn a_whole_partial_file_is_only_checked() {
        let fixture = Fixture::new(vec![Answer::Status(500)]).await;
        std::fs::write(part_path(&fixture.path()), &fixture.body).unwrap();
        fixture.run().await.unwrap();
        fixture.assert_installed();
        assert!(fixture.ranges().is_empty());
    }

    #[tokio::test]
    async fn a_server_without_range_starts_over_cleanly() {
        let fixture = Fixture::new(vec![Answer::Whole { drop_after: None }]).await;
        std::fs::write(part_path(&fixture.path()), vec![9u8; 40_000]).unwrap();
        fixture.run().await.unwrap();
        fixture.assert_installed();
        assert_eq!(fixture.ranges(), vec![Some(40_000)]);
    }

    #[tokio::test]
    async fn a_page_from_a_proxy_leaves_the_partial_file_alone() {
        for has_length in [true, false] {
            let fixture = Fixture::new(vec![Answer::Page { has_length }, FULL]).await;
            std::fs::write(part_path(&fixture.path()), &fixture.body[..100_000]).unwrap();
            assert_eq!(
                fixture.run().await,
                Err(Stop::Failed(DownloadFailure::Server { status: 200 }))
            );
            assert_eq!(size_of(&part_path(&fixture.path())), Some(100_000));
            fixture.run().await.unwrap();
            fixture.assert_installed();
            assert_eq!(fixture.ranges(), vec![Some(100_000), Some(100_000)]);
        }
    }

    #[tokio::test]
    async fn a_wrong_hash_deletes_the_partial_file_so_the_next_try_starts_clean() {
        let fixture = Fixture::new(vec![FULL]).await;
        std::fs::write(part_path(&fixture.path()), vec![9u8; 40_000]).unwrap();
        assert_eq!(
            fixture.run().await,
            Err(Stop::Failed(DownloadFailure::Checksum))
        );
        assert!(!part_path(&fixture.path()).exists());
        assert!(!fixture.path().exists());
        fixture.run().await.unwrap();
        fixture.assert_installed();
    }

    #[tokio::test]
    async fn a_connection_that_keeps_dropping_gives_up_after_three_retries_and_keeps_the_part() {
        let fixture = Fixture::new(vec![Answer::Ranged {
            drop_after: Some(1_000),
        }])
        .await;
        assert_eq!(
            fixture.run().await,
            Err(Stop::Failed(DownloadFailure::Connection))
        );
        assert_eq!(fixture.ranges().len(), 4);
        assert_eq!(size_of(&part_path(&fixture.path())), Some(4_000));
    }

    #[tokio::test]
    async fn a_missing_file_fails_at_once_and_a_busy_server_is_tried_again() {
        let missing = Fixture::new(vec![Answer::Status(404)]).await;
        assert_eq!(
            missing.run().await,
            Err(Stop::Failed(DownloadFailure::Server { status: 404 }))
        );
        assert_eq!(missing.ranges().len(), 1);

        let busy = Fixture::new(vec![Answer::Status(503), FULL]).await;
        busy.run().await.unwrap();
        busy.assert_installed();
    }

    #[tokio::test]
    async fn cancel_keeps_the_partial_file_and_the_next_try_continues() {
        let fixture = Fixture::new(vec![Answer::Stall { after: 200_000 }, FULL]).await;
        let (sender, mut cancel) = watch::channel(false);
        let part = part_path(&fixture.path());
        let stopper = async {
            while size_of(&part).unwrap_or(0) < 200_000 {
                tokio::time::sleep(Duration::from_millis(5)).await;
            }
            sender.send(true).unwrap();
        };
        let report = |_, _| {};
        let downloader = fixture.downloader(&report);
        let (result, ()) = tokio::join!(downloader.run(&mut cancel), stopper);
        assert_eq!(result, Err(Stop::Cancelled));
        assert_eq!(partial_size(fixture.dir.path(), fixture.spec), 200_000);
    }

    #[tokio::test]
    async fn too_little_space_is_refused_before_any_request() {
        let fixture = Fixture::new(vec![FULL]).await;
        std::fs::write(part_path(&fixture.path()), &fixture.body[..100_000]).unwrap();
        let report = |_, _| {};
        let mut downloader = fixture.downloader(&report);
        downloader.free_space = |_| Some(150_000);
        let (_sender, mut cancel) = watch::channel(false);
        assert_eq!(
            downloader.run(&mut cancel).await,
            Err(Stop::Failed(DownloadFailure::DiskFull {
                needed: 200_000,
                free: 150_000
            }))
        );
        assert!(fixture.ranges().is_empty());
        downloader.free_space = |_| Some(200_000);
        downloader.run(&mut cancel).await.unwrap();
    }

    #[tokio::test]
    async fn a_file_of_the_right_size_is_hashed_once_before_it_is_trusted() {
        let fixture = Fixture::new(vec![FULL]).await;
        std::fs::write(fixture.path(), vec![9u8; fixture.body.len()]).unwrap();
        fixture.run().await.unwrap();
        fixture.assert_installed();
        assert_eq!(fixture.ranges(), vec![None]);

        fixture.run().await.unwrap();
        assert_eq!(fixture.ranges().len(), 1);
    }

    #[tokio::test]
    async fn one_download_at_a_time_and_a_second_start_joins_it() {
        let fixture = Fixture::new(vec![FULL]).await;
        let other = super::super::models::spec("whisper-base").unwrap();
        let downloads = Downloads::default();
        let receiver = downloads.begin(fixture.spec).unwrap().unwrap();
        assert!(downloads.begin(fixture.spec).unwrap().is_none());
        assert!(downloads.begin(other).is_err());
        downloads.cancel();
        assert!(*receiver.borrow());
        assert!(downloads.is_running("test"));

        downloads.set(VoiceDownload::Failed {
            model: "test",
            failure: DownloadFailure::Connection,
        });
        downloads.cancel();
        assert_eq!(downloads.status(), VoiceDownload::Idle);
        assert!(downloads.begin(other).unwrap().is_some());
    }

    #[test]
    fn free_space_is_known_for_the_temp_folder() {
        assert!(free_space(&std::env::temp_dir()).unwrap() > 0);
    }

    #[test]
    fn hex_matches_known_digest() {
        assert_eq!(
            to_hex(&Sha256::digest(b"abc")),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }
}
