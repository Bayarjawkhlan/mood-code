use tokio::io::{AsyncBufRead, AsyncBufReadExt};
use tokio::process::Command;

pub fn in_own_group(command: &mut Command) -> &mut Command {
    #[cfg(unix)]
    command.process_group(0);
    command
}

// Only for a child spawned with `in_own_group`: its pid is then its group id. The id is not reused while the group
// still has members, which is the only case where the kill matters.
pub fn kill_group(pid: Option<u32>) {
    #[cfg(unix)]
    if let Some(group) = pid.and_then(|pid| libc::pid_t::try_from(pid).ok()) {
        // SAFETY: killpg takes plain integers and only sends a signal; a group that is gone fails with ESRCH.
        unsafe {
            libc::killpg(group, libc::SIGKILL);
        }
    }
    #[cfg(not(unix))]
    let _ = pid;
}

// `tokio::io::Lines` ends at a byte that is not UTF-8, and a reader that stops there closes the pipe under a child
// that is still writing. This one replaces such bytes and reads on.
pub struct LossyLines<R> {
    reader: R,
    // Kept across calls so a call dropped mid-line loses nothing.
    line: Vec<u8>,
}

pub fn lossy_lines<R: AsyncBufRead + Unpin>(reader: R) -> LossyLines<R> {
    LossyLines {
        reader,
        line: Vec::new(),
    }
}

impl<R: AsyncBufRead + Unpin> LossyLines<R> {
    pub async fn next_line(&mut self) -> std::io::Result<Option<String>> {
        let read = self.reader.read_until(b'\n', &mut self.line).await?;
        if read == 0 && self.line.is_empty() {
            return Ok(None);
        }
        let mut line = std::mem::take(&mut self.line);
        if line.last() == Some(&b'\n') {
            line.pop();
            if line.last() == Some(&b'\r') {
                line.pop();
            }
        }
        Ok(Some(String::from_utf8_lossy(&line).into_owned()))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn lines_with_bytes_that_are_not_utf8_are_kept() {
        let bytes: &[u8] = b"one\r\nbad \xff byte\n\nlast";
        let mut lines = lossy_lines(tokio::io::BufReader::new(bytes));
        let mut read = Vec::new();
        while let Some(line) = lines.next_line().await.unwrap() {
            read.push(line);
        }
        assert_eq!(read, ["one", "bad \u{fffd} byte", "", "last"]);
    }
}
