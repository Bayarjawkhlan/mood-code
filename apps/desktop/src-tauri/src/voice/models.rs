use std::path::{Path, PathBuf};

use crate::error::{AppError, AppResult};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Engine {
    Whisper,
    Parakeet,
}

pub struct ModelFile {
    pub name: &'static str,
    pub url: &'static str,
    // Hugging Face's LFS oid and size; vocab files are plain git blobs, hashed once by hand.
    pub sha256: &'static str,
    pub size: u64,
}

pub struct ModelSpec {
    pub id: &'static str,
    pub engine: Engine,
    // Parakeet's files load from one folder; Whisper's single file sits directly in `models/`.
    pub folder: Option<&'static str>,
    pub files: &'static [ModelFile],
    // None hears Whisper's ~100 languages.
    pub languages: Option<&'static [&'static str]>,
}

const PARAKEET_V3_LANGUAGES: &[&str] = &[
    "bg", "hr", "cs", "da", "nl", "en", "et", "fi", "fr", "de", "el", "hu", "it", "lv", "lt", "mt",
    "pl", "pt", "ro", "sk", "sl", "es", "sv", "ru", "uk",
];

pub const MODELS: &[ModelSpec] = &[
    ModelSpec {
        id: "whisper-base",
        engine: Engine::Whisper,
        folder: None,
        files: &[ModelFile {
            name: "ggml-base.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-base.bin",
            sha256: "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe",
            size: 147_951_465,
        }],
        languages: None,
    },
    ModelSpec {
        id: "whisper-small",
        engine: Engine::Whisper,
        folder: None,
        files: &[ModelFile {
            name: "ggml-small.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-small.bin",
            sha256: "1be3a9b2063867b937e64e2ec7483364a79917e157fa98c5d94b5c1fffea987b",
            size: 487_601_967,
        }],
        languages: None,
    },
    ModelSpec {
        id: "whisper-large-v3-turbo",
        engine: Engine::Whisper,
        folder: None,
        files: &[ModelFile {
            name: "ggml-large-v3-turbo.bin",
            url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/5359861c739e955e79d9a303bcbc70fb988958b1/ggml-large-v3-turbo.bin",
            sha256: "1fc70f774d38eb169993ac391eea357ef47c88757ef72ee5943879b7e8e2bc69",
            size: 1_624_555_275,
        }],
        languages: None,
    },
    ModelSpec {
        id: "parakeet-tdt-v2",
        engine: Engine::Parakeet,
        folder: Some("parakeet-tdt-0.6b-v2"),
        files: &[
            ModelFile {
                name: "encoder-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/adf8a747f5575a5305f17542fba5c695b2adea18/encoder-model.int8.onnx",
                sha256: "3e0581fda6ab843888b51e56d7ee78b6d5bc3237ec113af1f732d1d5286aa155",
                size: 652_184_014,
            },
            ModelFile {
                name: "decoder_joint-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/adf8a747f5575a5305f17542fba5c695b2adea18/decoder_joint-model.int8.onnx",
                sha256: "a449f49acd68979d418651dd2dcb737cc0f1bf0225e009e29ee326354edbf7d3",
                size: 8_998_286,
            },
            ModelFile {
                name: "nemo128.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/adf8a747f5575a5305f17542fba5c695b2adea18/nemo128.onnx",
                sha256: "a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f",
                size: 139_764,
            },
            ModelFile {
                name: "vocab.txt",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v2-onnx/resolve/adf8a747f5575a5305f17542fba5c695b2adea18/vocab.txt",
                sha256: "ec182b70dd42113aff6c5372c75cac58c952443eb22322f57bbd7f53977d497d",
                size: 9_384,
            },
        ],
        languages: Some(&["en"]),
    },
    ModelSpec {
        id: "parakeet-tdt-v3",
        engine: Engine::Parakeet,
        folder: Some("parakeet-tdt-0.6b-v3"),
        files: &[
            ModelFile {
                name: "encoder-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/96a516af41686ac16739edcdf3f3292d8cab5789/encoder-model.int8.onnx",
                sha256: "6139d2fa7e1b086097b277c7149725edbab89cc7c7ae64b23c741be4055aff09",
                size: 652_183_999,
            },
            ModelFile {
                name: "decoder_joint-model.int8.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/96a516af41686ac16739edcdf3f3292d8cab5789/decoder_joint-model.int8.onnx",
                sha256: "eea7483ee3d1a30375daedc8ed83e3960c91b098812127a0d99d1c8977667a70",
                size: 18_202_004,
            },
            ModelFile {
                name: "nemo128.onnx",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/96a516af41686ac16739edcdf3f3292d8cab5789/nemo128.onnx",
                sha256: "a9fde1486ebfcc08f328d75ad4610c67835fea58c73ba57e3209a6f6cf019e9f",
                size: 139_764,
            },
            ModelFile {
                name: "vocab.txt",
                url: "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/96a516af41686ac16739edcdf3f3292d8cab5789/vocab.txt",
                sha256: "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
                size: 93_939,
            },
        ],
        languages: Some(PARAKEET_V3_LANGUAGES),
    },
];

// Without the `onnx` cfg (Intel Macs, see build.rs) Parakeet can't load, so it is hidden there.
pub fn is_available(spec: &ModelSpec) -> bool {
    cfg!(onnx) || spec.engine == Engine::Whisper
}

pub fn spec(id: &str) -> AppResult<&'static ModelSpec> {
    MODELS
        .iter()
        .find(|model| model.id == id && is_available(model))
        .ok_or_else(|| AppError::msg(format!("There is no speech model called {id}.")))
}

pub fn model_dir(models: &Path, spec: &ModelSpec) -> PathBuf {
    spec.folder
        .map_or_else(|| models.to_path_buf(), |folder| models.join(folder))
}

pub fn is_installed(models: &Path, spec: &ModelSpec) -> bool {
    let dir = model_dir(models, spec);
    spec.files.iter().all(|file| {
        std::fs::metadata(dir.join(file.name)).is_ok_and(|metadata| metadata.len() == file.size)
    })
}

pub fn total_size(spec: &ModelSpec) -> u64 {
    spec.files.iter().map(|file| file.size).sum()
}
