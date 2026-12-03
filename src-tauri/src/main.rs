// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    mood_code_lib::shell_env::inherit_login_path();
    mood_code_lib::run()
}
