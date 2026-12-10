fn main() {
    println!("cargo::rustc-check-cfg=cfg(onnx)");
    let is_intel_mac = std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos")
        && std::env::var("CARGO_CFG_TARGET_ARCH").as_deref() == Ok("x86_64");
    if !is_intel_mac {
        println!("cargo::rustc-cfg=onnx");
    }
    tauri_build::build()
}
