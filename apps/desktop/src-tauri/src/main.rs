// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    if let Some(code) = mood_code_lib::memory::serve_mcp_if_asked() {
        std::process::exit(code);
    }
    if let Some(code) = mood_code_lib::music::serve_if_asked() {
        std::process::exit(code);
    }
    mood_code_lib::system::shell_env::inherit_login_path();
    mood_code_lib::run()
}
