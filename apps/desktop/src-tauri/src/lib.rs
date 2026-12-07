mod accounts;
mod agents;
mod checkpoints;
mod error;
mod fonts;
mod formatter;
mod fs;
mod git;
mod history;
mod issues;
mod limit_resume;
pub mod memory;
mod menu;
mod power;
mod process;
mod projects;
mod providers;
mod remote;
mod scheduler;
mod search;
pub mod shell_env;
mod simulators;
mod source_control;
mod store;
mod terminal;
mod themes;
mod tray;
mod updates;
mod usage;
mod voice;
mod window;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let providers = providers::Providers::default();
    let remote = remote::Remote::default();
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(agents::RunsState::default())
        .manage(agents::SessionHost::new(providers.clone()))
        .manage(providers.clone())
        .manage(fs::WatcherState::default())
        .manage(voice::VoiceState::default())
        .manage(formatter::FormatterDownloads::default())
        .manage(terminal::Terminals::default())
        .manage(history::History::default())
        .manage(search::Searches::default())
        .manage(power::KeepAwake::default())
        .manage(menu::QuitState::default())
        .manage(menu::KeyRepeat::default())
        .manage(scheduler::Scheduler::default())
        .manage(memory::Memory::default())
        .manage(fonts::Fonts::default())
        .manage(source_control::GitProbe::default())
        .manage(limit_resume::LimitResumes::default())
        .manage(updates::Updates::default())
        .manage(remote.clone())
        .on_window_event(terminal::on_window_event)
        .on_page_load(remote::on_page_load)
        .on_window_event(tray::on_window_event)
        .setup(move |app| {
            window::create_main(app.handle())?;
            providers.init(&store::data_dir(app.handle())?);
            agents::host::prune_stale_images(app.handle());
            tray::setup(app.handle())?;
            #[cfg(target_os = "macos")]
            menu::watch_key_repeat(app.handle());
            scheduler::start(app.handle());
            limit_resume::start(app.handle());
            source_control::warm_git_probe(app.handle());
            remote.init(app.handle(), store::data_dir(app.handle())?);
            Ok(())
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(menu::app_menu)
        .on_menu_event(menu::on_menu_event);
    builder
        .invoke_handler(tauri::generate_handler![
            fonts::fonts_list,
            themes::themes_search,
            themes::themes_install,
            themes::themes_fetch_url,
            fs::list_dir,
            fs::list_files,
            fs::read_file,
            fs::write_file,
            fs::watch_dir,
            fs::fs_create_file,
            fs::fs_create_dir,
            fs::fs_resolve_paths,
            formatter::format_resolve,
            formatter::format_text,
            formatter::prettier::prettier_config,
            formatter::formatters_status,
            formatter::formatter_download,
            formatter::formatter_uninstall,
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
            source_control::git_tool_status,
            source_control::scm_provider_status,
            simulators::simulator_tools,
            simulators::simulator_devices,
            simulators::simulator_open,
            simulators::simulator_shutdown,
            simulators::simulator_erase,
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
            providers::providers_list,
            providers::providers_kinds,
            providers::providers_detect,
            providers::provider_create,
            providers::provider_update,
            providers::provider_delete,
            providers::provider_set_env,
            providers::provider_set_models,
            accounts::accounts_detect,
            accounts::account_inspect,
            usage::usage_read,
            limit_resume::limit_resume_set,
            limit_resume::limit_resume_clear,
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
            scheduler::scheduler_sync,
            scheduler::schedule_preview,
            scheduler::schedule_dir,
            scheduler::schedule_files,
            scheduler::schedule_write_instructions,
            scheduler::schedule_resolve_proposal,
            scheduler::schedule_remove,
            scheduler::schedule_import_list,
            power::power_keep_awake,
            menu::app_set_quit_mode,
            menu::app_quit,
            updates::app_about,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            menu::menu_set,
            window::window_close,
            memory::memory_configure,
            memory::memory_vault,
            memory::memory_notes,
            memory::memory_project_folders,
            memory::memory_delete,
            memory::memory_undo,
            memory::memory_curate,
            remote::remote_status,
            remote::remote_configure,
            remote::remote_pair_start,
            remote::remote_pair_cancel,
            remote::remote_pair_answer,
            remote::remote_revoke,
            remote::remote_reset_key,
            remote::remote_attach,
            remote::remote_reply,
            remote::remote_publish,
            remote::remote_file_list,
            remote::remote_file_read,
        ])
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                app.state::<agents::SessionHost>().kill_servers_now();
                app.state::<remote::Remote>().shutdown();
            }
            tray::on_run_event(app, event);
        });
}
