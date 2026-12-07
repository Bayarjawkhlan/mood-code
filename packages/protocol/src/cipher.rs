use crypto_secretbox::aead::{Aead, KeyInit};
use crypto_secretbox::{Key, Nonce, XSalsa20Poly1305};
use zeroize::Zeroizing;

use crate::envelope::MAX_FRAME_BYTES;

pub const TAG_BYTES: usize = 16;
pub const MAX_PLAINTEXT_BYTES: usize = MAX_FRAME_BYTES - TAG_BYTES;

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
pub enum CipherError {
    #[error("frame is larger than {MAX_FRAME_BYTES} bytes")]
    TooLarge,
    #[error("frame did not decrypt at the expected counter")]
    Rejected,
    #[error("frame counter is exhausted")]
    Exhausted,
}

pub fn counter_nonce(counter: u64) -> [u8; 24] {
    let mut nonce = [0u8; 24];
    nonce[..8].copy_from_slice(&counter.to_be_bytes());
    nonce
}

pub(crate) fn seal_with(key: &[u8; 32], counter: u64, plaintext: &[u8]) -> Vec<u8> {
    let cipher = XSalsa20Poly1305::new(Key::from_slice(key));
    cipher
        .encrypt(Nonce::from_slice(&counter_nonce(counter)), plaintext)
        .expect("XSalsa20Poly1305 encryption has no failure case for in-memory buffers")
}

pub(crate) fn open_with(key: &[u8; 32], counter: u64, frame: &[u8]) -> Option<Vec<u8>> {
    let cipher = XSalsa20Poly1305::new(Key::from_slice(key));
    cipher
        .decrypt(Nonce::from_slice(&counter_nonce(counter)), frame)
        .ok()
}

pub struct Sealer {
    key: Zeroizing<[u8; 32]>,
    next: u64,
}

impl Sealer {
    pub(crate) fn new(key: Zeroizing<[u8; 32]>) -> Self {
        Self { key, next: 0 }
    }

    pub fn counter(&self) -> u64 {
        self.next
    }

    pub fn seal(&mut self, plaintext: &[u8]) -> Result<Vec<u8>, CipherError> {
        if plaintext.len() > MAX_PLAINTEXT_BYTES {
            return Err(CipherError::TooLarge);
        }
        let counter = self.next;
        self.next = counter.checked_add(1).ok_or(CipherError::Exhausted)?;
        Ok(seal_with(&self.key, counter, plaintext))
    }
}

// After one bad frame the opener refuses everything: the counters are out of step and the connection must close.
pub struct Opener {
    key: Zeroizing<[u8; 32]>,
    next: u64,
    failed: bool,
}

impl Opener {
    pub(crate) fn new(key: Zeroizing<[u8; 32]>) -> Self {
        Self {
            key,
            next: 0,
            failed: false,
        }
    }

    pub fn counter(&self) -> u64 {
        self.next
    }

    pub fn open(&mut self, frame: &[u8]) -> Result<Vec<u8>, CipherError> {
        if self.failed {
            return Err(CipherError::Rejected);
        }
        if frame.len() > MAX_FRAME_BYTES {
            self.failed = true;
            return Err(CipherError::TooLarge);
        }
        let counter = self.next;
        let Some(next) = counter.checked_add(1) else {
            self.failed = true;
            return Err(CipherError::Exhausted);
        };
        match open_with(&self.key, counter, frame) {
            Some(plaintext) => {
                self.next = next;
                Ok(plaintext)
            }
            None => {
                self.failed = true;
                Err(CipherError::Rejected)
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pair() -> (Sealer, Opener) {
        (
            Sealer::new(Zeroizing::new([7; 32])),
            Opener::new(Zeroizing::new([7; 32])),
        )
    }

    #[test]
    fn frames_open_in_order() {
        let (mut sealer, mut opener) = pair();
        for text in ["one", "two", "three"] {
            let frame = sealer.seal(text.as_bytes()).unwrap();
            assert_eq!(opener.open(&frame).unwrap(), text.as_bytes());
        }
        assert_eq!(opener.counter(), 3);
    }

    #[test]
    fn tampered_frame_is_rejected() {
        let (mut sealer, mut opener) = pair();
        let mut frame = sealer.seal(b"hello").unwrap();
        let last = frame.len() - 1;
        frame[last] ^= 1;
        assert_eq!(opener.open(&frame), Err(CipherError::Rejected));
    }

    #[test]
    fn replayed_frame_is_rejected() {
        let (mut sealer, mut opener) = pair();
        let frame = sealer.seal(b"hello").unwrap();
        opener.open(&frame).unwrap();
        assert_eq!(opener.open(&frame), Err(CipherError::Rejected));
    }

    #[test]
    fn reordered_frames_are_rejected_and_the_opener_stays_closed() {
        let (mut sealer, mut opener) = pair();
        let first = sealer.seal(b"first").unwrap();
        let second = sealer.seal(b"second").unwrap();
        assert_eq!(opener.open(&second), Err(CipherError::Rejected));
        assert_eq!(opener.open(&first), Err(CipherError::Rejected));
    }

    #[test]
    fn oversized_frames_are_refused() {
        let (mut sealer, mut opener) = pair();
        assert_eq!(
            sealer.seal(&vec![0; MAX_PLAINTEXT_BYTES + 1]),
            Err(CipherError::TooLarge)
        );
        assert!(sealer.seal(&vec![0; MAX_PLAINTEXT_BYTES]).is_ok());
        assert_eq!(
            opener.open(&vec![0; MAX_FRAME_BYTES + 1]),
            Err(CipherError::TooLarge)
        );
    }

    #[test]
    fn nonce_is_big_endian_counter_then_zeros() {
        let nonce = counter_nonce(0x0102_0304_0506_0708);
        assert_eq!(&nonce[..8], &[1, 2, 3, 4, 5, 6, 7, 8]);
        assert_eq!(&nonce[8..], &[0; 16]);
    }
}
