mod accounts;
mod agents;
mod checkpoints;
mod error;
mod formatter;
mod fs;
mod git;
mod history;
mod issues;
#[cfg(target_os = "macos")]
mod menu;
mod process;
mod projects;
mod search;
pub mod shell_env;
mod store;
mod terminal;
mod usage;
mod voice;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .manage(agents::RunsState::default())
        .manage(agents::SessionHost::default())
        .manage(fs::WatcherState::default())
        .manage(voice::VoiceState::default())
        .manage(terminal::Terminals::default())
        .manage(history::History::default())
        .manage(search::Searches::default())
        .on_window_event(terminal::on_window_event)
        .setup(|app| {
            agents::host::prune_stale_images(app.handle());
            Ok(())
        });
    #[cfg(target_os = "macos")]
    let builder = builder.menu(menu::app_menu);
    builder
        .invoke_handler(tauri::generate_handler![
            fs::list_dir,
            fs::list_files,
            fs::read_file,
            fs::write_file,
            fs::watch_dir,
            fs::fs_create_file,
            fs::fs_create_dir,
            formatter::format_resolve,
            formatter::format_text,
            formatter::prettier_config,
            formatter::formatters_missing,
            formatter::formatter_install,
            git::git_status,
            git::git_init,
            git::git_diff_summary,
            git::git_branches,
            git::git_checkout,
            git::git_create_branch,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_file_versions,
            git::git_commit,
            git::git_push,
            git::git_generate_commit_message,
            git::gh_status,
            git::gh_pr_create,
            issues::issues_repo,
            issues::issues_list,
            issues::issues_view,
            issues::issues_labels,
            projects::project_icon,
            projects::image_data_url,
            projects::scratch_dir,
            projects::scratch_remove,
            projects::save_project_icon,
            projects::read_project_icon,
            projects::remove_project_icon,
            store::load_state,
            store::save_state,
            store::backup_state,
            agents::oneshot::agent_run,
            agents::oneshot::agent_cancel,
            agents::host::session_open,
            agents::host::session_send,
            agents::host::session_interrupt,
            agents::host::session_set_options,
            agents::host::agent_answer_approval,
            agents::attachments::agent_inspect_paths,
            agents::host::session_rewind,
            agents::host::session_fork,
            agents::host::session_side_question,
            agents::host::session_move_account,
            agents::host::session_close,
            agents::host::provider_catalog,
            accounts::accounts_detect,
            accounts::account_inspect,
            usage::usage_read,
            checkpoints::checkpoint_create,
            checkpoints::checkpoint_restore,
            checkpoints::checkpoints_prune,
            voice::voice_model_status,
            voice::voice_model_download,
            voice::voice_transcribe,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            history::history_suggest,
            history::history_clear,
            search::search_start,
            search::search_cancel,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
