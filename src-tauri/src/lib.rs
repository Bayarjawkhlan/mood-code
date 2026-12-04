mod agents;
mod error;
mod fs;
mod git;
mod projects;
pub mod shell_env;
mod store;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(agents::RunsState::default())
        .manage(fs::WatcherState::default())
        .invoke_handler(tauri::generate_handler![
            fs::list_dir,
            fs::list_files,
            fs::read_file,
            fs::write_file,
            fs::watch_dir,
            git::git_status,
            projects::project_icon,
            projects::image_data_url,
            projects::scratch_dir,
            store::load_state,
            store::save_state,
            agents::agent_run,
            agents::agent_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
