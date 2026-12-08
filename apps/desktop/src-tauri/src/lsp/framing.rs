use std::fmt;

const HEADER_END: &[u8] = b"\r\n\r\n";
// A header block longer than this is not LSP; without a cap a stream of garbage would buffer forever.
const MAX_HEADER: usize = 4096;

#[derive(Debug, PartialEq, Eq)]
pub enum FrameError {
    MissingLength,
    BadHeader(String),
}

impl fmt::Display for FrameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::MissingLength => write!(f, "a message had no Content-Length header"),
            Self::BadHeader(line) => write!(f, "unreadable header: {line}"),
        }
    }
}

pub fn encode(body: &str) -> Vec<u8> {
    let mut frame = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
    frame.extend_from_slice(body.as_bytes());
    frame
}

#[derive(Default)]
pub struct FrameReader {
    buffer: Vec<u8>,
}

impl FrameReader {
    pub fn push(&mut self, bytes: &[u8]) {
        self.buffer.extend_from_slice(bytes);
    }

    // `Ok(None)` waits for more bytes. An error drops the broken header so reading can go on after it.
    pub fn next_frame(&mut self) -> Result<Option<String>, FrameError> {
        let Some(end) = find(&self.buffer, HEADER_END) else {
            if self.buffer.len() > MAX_HEADER {
                let line = String::from_utf8_lossy(&self.buffer[..64]).into_owned();
                self.buffer.clear();
                return Err(FrameError::BadHeader(line));
            }
            return Ok(None);
        };
        let header = String::from_utf8_lossy(&self.buffer[..end]).into_owned();
        let length = match content_length(&header) {
            Ok(length) => length,
            Err(error) => {
                self.buffer.drain(..end + HEADER_END.len());
                return Err(error);
            }
        };
        let start = end + HEADER_END.len();
        if self.buffer.len() < start + length {
            return Ok(None);
        }
        let body = String::from_utf8_lossy(&self.buffer[start..start + length]).into_owned();
        self.buffer.drain(..start + length);
        Ok(Some(body))
    }
}

fn find(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack
        .windows(needle.len())
        .position(|window| window == needle)
}

fn content_length(header: &str) -> Result<usize, FrameError> {
    let mut length = None;
    for line in header.split("\r\n") {
        let Some((name, value)) = line.split_once(':') else {
            return Err(FrameError::BadHeader(line.to_string()));
        };
        if name.trim().eq_ignore_ascii_case("content-length") {
            let parsed = value
                .trim()
                .parse::<usize>()
                .map_err(|_| FrameError::BadHeader(line.to_string()))?;
            length = Some(parsed);
        }
    }
    length.ok_or(FrameError::MissingLength)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_all(reader: &mut FrameReader) -> Vec<String> {
        let mut frames = Vec::new();
        while let Some(frame) = reader.next_frame().unwrap() {
            frames.push(frame);
        }
        frames
    }

    #[test]
    fn encode_counts_bytes_not_characters() {
        let frame = encode("{\"a\":\"é\"}");
        assert_eq!(
            frame,
            b"Content-Length: 10\r\n\r\n{\"a\":\"\xc3\xa9\"}".to_vec()
        );
    }

    #[test]
    fn a_frame_round_trips() {
        let mut reader = FrameReader::default();
        reader.push(&encode(r#"{"jsonrpc":"2.0","id":1}"#));
        assert_eq!(read_all(&mut reader), vec![r#"{"jsonrpc":"2.0","id":1}"#]);
        assert_eq!(reader.next_frame(), Ok(None));
    }

    #[test]
    fn a_frame_split_anywhere_waits_for_the_rest() {
        let frame = encode(r#"{"method":"textDocument/publishDiagnostics","text":"ünïcödé"}"#);
        for split in 1..frame.len() {
            let mut reader = FrameReader::default();
            reader.push(&frame[..split]);
            assert_eq!(reader.next_frame(), Ok(None), "split at {split}");
            reader.push(&frame[split..]);
            assert_eq!(read_all(&mut reader).len(), 1, "split at {split}");
        }
    }

    #[test]
    fn several_frames_in_one_read_come_out_in_order() {
        let mut bytes = encode("{\"id\":1}");
        bytes.extend(encode("{\"id\":2}"));
        bytes.extend(&encode("{\"id\":3}")[..5]);
        let mut reader = FrameReader::default();
        reader.push(&bytes);
        assert_eq!(read_all(&mut reader), vec!["{\"id\":1}", "{\"id\":2}"]);
        reader.push(&encode("{\"id\":3}")[5..]);
        assert_eq!(read_all(&mut reader), vec!["{\"id\":3}"]);
    }

    #[test]
    fn header_names_ignore_case_and_other_headers_are_skipped() {
        let mut reader = FrameReader::default();
        reader.push(
            b"content-length: 2\r\nContent-Type: application/vscode-jsonrpc; charset=utf-8\r\n\r\n{}",
        );
        assert_eq!(read_all(&mut reader), vec!["{}"]);
    }

    #[test]
    fn a_header_without_a_length_is_an_error_and_reading_goes_on() {
        let mut reader = FrameReader::default();
        reader.push(b"Content-Type: x\r\n\r\n");
        reader.push(&encode("{}"));
        assert_eq!(reader.next_frame(), Err(FrameError::MissingLength));
        assert_eq!(read_all(&mut reader), vec!["{}"]);
    }

    #[test]
    fn a_bad_length_is_an_error() {
        let mut reader = FrameReader::default();
        reader.push(b"Content-Length: lots\r\n\r\n{}");
        assert!(matches!(reader.next_frame(), Err(FrameError::BadHeader(_))));
    }

    #[test]
    fn endless_bytes_without_a_header_end_are_dropped() {
        let mut reader = FrameReader::default();
        reader.push(&vec![b'x'; MAX_HEADER + 1]);
        assert!(matches!(reader.next_frame(), Err(FrameError::BadHeader(_))));
        reader.push(&encode("{}"));
        assert_eq!(read_all(&mut reader), vec!["{}"]);
    }
}
