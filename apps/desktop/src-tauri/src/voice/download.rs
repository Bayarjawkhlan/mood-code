use std::sync::Mutex;

use serde::Serialize;
use tokio::sync::watch;

use super::models::{ModelSpec, total_size};
use crate::error::{AppError, AppResult};
use crate::system::download::{DownloadFailure, DownloadPhase};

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

#[cfg(test)]
mod tests {
    use super::super::models::spec;
    use super::*;

    #[test]
    fn one_download_at_a_time_and_a_second_start_joins_it() {
        let first = spec("whisper-small").unwrap();
        let other = spec("whisper-base").unwrap();
        let downloads = Downloads::default();
        let receiver = downloads.begin(first).unwrap().unwrap();
        assert!(downloads.begin(first).unwrap().is_none());
        assert!(downloads.begin(other).is_err());
        downloads.cancel();
        assert!(*receiver.borrow());
        assert!(downloads.is_running("whisper-small"));

        downloads.set(VoiceDownload::Failed {
            model: "whisper-small",
            failure: DownloadFailure::Connection,
        });
        downloads.cancel();
        assert_eq!(downloads.status(), VoiceDownload::Idle);
        assert!(downloads.begin(other).unwrap().is_some());
    }
}
