fn main() {
    println!("cargo::rustc-check-cfg=cfg(onnx)");
    let is_intel_mac = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64");
    if !is_intel_mac {
        println!("cargo::rustc-cfg=onnx");
    }
    // cpal calls a function that macOS has had since 14.2 only. Without this, older systems refuse to start the app.
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo::rustc-link-arg=-Wl,-weak_framework,CoreAudio");
    }
    tauri_build::build()
}
