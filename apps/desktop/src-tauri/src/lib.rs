mod agents;
mod app;
mod appearance;
mod automation;
mod bots;
mod cli_history;
mod code_suggestions;
mod connections;
mod environments;
mod error;
mod formatter;
mod git;
mod hub;
mod jobs;
mod lsp;
pub mod memory;
pub mod music;
mod orchestration;
mod plugins;
mod providers;
mod remote;
mod simulators;
mod skills;
pub mod system;
mod terminal;
mod user_plugins;
mod voice;
mod workspace;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let providers = providers::Providers::default();
    let cli_updates = providers::updates::CliUpdates::default();
    let remote = remote::Remote::default();
    let environments = environments::Environments::default();
    let connections = connections::Connections::default();
    let code_suggestions = code_suggestions::CodeSuggestions::default();
    let music = music::Music::default();
    let mut context = tauri::generate_context!();
    app::store::separate_dev_build(context.config_mut());
    let mut builder = tauri::Builder::default();
    // Registered first, so a second copy exits before anything opens the data. With a data dir of its own it may run.
    if !app::store::data_dir_overridden() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            app::window::on_second_launch(app, &args);
        }));
    }
    let builder = builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(jobs::check::JobChecks::default())
        .manage(agents::RunsState::default())
        .manage(agents::SessionHost::new(providers.clone()))
        .manage(providers.clone())
        .manage(cli_updates.clone())
        .manage(providers::usage::scan::UsageLogs::default())
        .manage(workspace::fs::WatcherState::default())
        .manage(workspace::editor_state::QuitFlush::default())
        .manage(workspace::preview::Previews::default())
        .register_asynchronous_uri_scheme_protocol(
            workspace::preview::SCHEME,
            workspace::preview::handle,
        )
        .manage(user_plugins::UserPlugins::default())
        .register_asynchronous_uri_scheme_protocol(user_plugins::SCHEME, user_plugins::handle)
        .manage(voice::VoiceState::new(music.clone()))
        .manage(music.clone())
        .manage(voice::anywhere::Anywhere::default())
        .manage(plugins::Plugins::default())
        .manage(lsp::LanguageServers::default())
        .manage(lsp::check::Checks::default())
        .manage(terminal::Terminals::default())
        .manage(terminal::history::History::default())
        .manage(workspace::search::Searches::default())
        .manage(workspace::symbols::SymbolIndexes::default())
        .manage(system::power::KeepAwake::default())
        .manage(system::activity::Activity::default())
        .manage(app::menu::QuitState::default())
        .manage(automation::scheduler::Scheduler::default())
        .manage(automation::files::ScheduleFolders::default())
        .manage(automation::github::GithubPoller::default())
        .manage(automation::github::OwnPulls::default())
        .manage(automation::events::Automations::default())
        .manage(automation::agent::Proposals::default())
        .manage(memory::Memory::default())
        .manage(bots::Bots::default())
        .manage(bots::GithubChannels::default())
        .manage(bots::BotServices::default())
        .manage(skills::Skills::default())
        .manage(hub::Hub::default())
        .manage(appearance::fonts::Fonts::default())
        .manage(git::source_control::GitProbe::default())
        .manage(git::history::GitReads::default())
        .manage(automation::limit_resume::LimitResumes::default())
        .manage(app::updates::Updates::default())
        .manage(app::window::IdeBounds::default())
        .manage(remote.clone())
        .manage(environments.clone())
        .manage(connections.clone())
        .manage(code_suggestions.clone())
        .manage(orchestration::Orchestration::default())
        .manage(cli_history::CliHistory::default())
        .on_window_event(terminal::on_window_event)
        .on_window_event(workspace::fs::on_window_event)
        .on_window_event(lsp::on_window_event)
        .on_window_event(app::window::on_window_event)
        .on_page_load(|webview, payload| {
            remote::on_page_load(webview, payload);
            orchestration::on_page_load(webview, payload);
            voice::on_page_load(webview, payload);
        })
        .on_window_event(voice::on_window_event)
        .on_window_event(app::tray::on_window_event)
        .setup(move |app| {
            user_plugins::init(app.handle());
            app::window::create_main(app.handle())?;
            providers.init(&app::store::data_dir(app.handle())?);
            cli_updates.init(&app::store::data_dir(app.handle())?);
            agents::host::prune_stale_images(app.handle());
            jobs::check::clear_clean_copies(app.handle());
            app::tray::setup(app.handle())?;
            #[cfg(target_os = "macos")]
            app::menu::watch_key_repeat(app.handle());
            automation::scheduler::start(app.handle());
            automation::limit_resume::start(app.handle());
            git::source_control::warm_git_probe(app.handle());
            system::guarded::protect(&app::store::data_dir(app.handle())?)?;
            remote.init(app.handle(), app::store::data_dir(app.handle())?);
            environments.init(app.handle(), app::store::data_dir(app.handle())?);
            connections.init(app.handle(), app::store::data_dir(app.handle())?);
            code_suggestions.init(app::store::data_dir(app.handle())?);
            bots::services::start(app.handle(), &app::store::data_dir(app.handle())?);
            orchestration::init(app.handle());
            cli_history::start(app.handle());
            music.start(app.handle())?;
            workspace::edits::init(app.handle());
            automation::events::start_web_calls(app.handle());
            automation::github::start(
                app.handle(),
                vec![
                    std::sync::Arc::new(bots::BotSource),
                    std::sync::Arc::new(automation::events::AutomationSource),
                ],
            );
            Ok(())
        });
    #[cfg(target_os = "macos")]
    let builder = builder
        .manage(app::menu::KeyRepeat::default())
        .menu(app::menu::app_menu)
        .on_menu_event(app::menu::on_menu_event);
    builder
        .invoke_handler(voice::anywhere::guard(tauri::generate_handler![
            appearance::fonts::fonts_list,
            appearance::themes::themes_search,
            appearance::themes::themes_install,
            appearance::themes::themes_fetch_url,
            workspace::fs::list_dir,
            workspace::fs::list_files,
            workspace::fs::read_file,
            workspace::fs::read_file_as,
            workspace::fs::write_file,
            workspace::editor_config::editor_config,
            workspace::editor_state::editor_state_load,
            workspace::editor_state::editor_session_save,
            workspace::editor_state::editor_draft_save,
            workspace::editor_state::editor_draft_drop,
            workspace::editor_state::editor_other_sessions,
            workspace::editor_state::editor_flushed,
            workspace::editor_state::editor_leave,
            workspace::fs::watch_dir,
            workspace::fs::fs_create_file,
            workspace::fs::fs_create_dir,
            workspace::fs::fs_copy,
            workspace::fs::fs_move,
            workspace::fs::fs_move_targets,
            workspace::fs::fs_rename,
            workspace::fs::fs_trash,
            workspace::fs::fs_resolve_paths,
            formatter::format_resolve,
            formatter::format_text,
            formatter::prettier::prettier_config,
            formatter::formatter_project,
            plugins::plugins_catalog,
            plugins::plugins_status,
            plugins::plugin_tool_install,
            plugins::plugin_tool_remove,
            plugins::plugin_remove,
            plugins::plugins_adopt,
            plugins::plugins_languages,
            plugins::folder::plugins_folder_languages,
            plugins::icon_theme_load,
            user_plugins::user_plugins_list,
            user_plugins::user_plugin_inspect_folder,
            user_plugins::user_plugin_inspect_git,
            user_plugins::user_plugin_inspect_cancel,
            user_plugins::user_plugin_review,
            user_plugins::user_plugin_approve,
            user_plugins::user_plugin_discard,
            user_plugins::user_plugin_set_enabled,
            user_plugins::user_plugin_check_update,
            user_plugins::user_plugin_update,
            user_plugins::user_plugin_reload,
            user_plugins::user_plugin_remove,
            user_plugins::user_plugin_check,
            user_plugins::user_plugin_tool_loading,
            user_plugins::user_plugin_theme,
            user_plugins::user_plugin_icon_theme,
            user_plugins::user_plugin_prompt,
            user_plugins::user_plugin_bot,
            user_plugins::user_plugin_automation,
            user_plugins::user_plugin_run,
            user_plugins::user_plugin_create,
            user_plugins::plugin_host_call,
            lsp::lsp_start,
            lsp::lsp_send,
            lsp::lsp_stop,
            lsp::lsp_memory,
            lsp::lint::lint_file,
            lsp::check::project_check,
            lsp::check::project_check_stop,
            git::git_status,
            git::git_init,
            git::git_diff_summary,
            git::git_changes,
            git::git_file_patch,
            git::git_branches,
            git::git_checkout,
            git::git_create_branch,
            git::git_stage,
            git::git_unstage,
            git::git_discard,
            git::git_file_versions,
            git::git_generated_files,
            git::lines::git_file_base,
            git::lines::git_stage_text,
            git::history::git_blame,
            git::history::git_history,
            git::history::git_commit_message,
            git::history::git_file_then,
            git::history::git_read_cancel,
            git::conflicts::git_conflicts,
            git::unfinished::git_unfinished,
            git::unfinished::git_unfinished_cancel,
            git::unfinished::git_unfinished_continue,
            git::discard::git_discard_undo,
            git::git_commit,
            git::git_push,
            git::git_generate_commit_message,
            git::gh_status,
            git::gh_pr_create,
            git::issues::issues_repo,
            git::issues::issues_list,
            git::issues::issues_view,
            git::issues::issues_labels,
            code_suggestions::code_suggestion_keys,
            code_suggestions::code_suggestion_key_save,
            code_suggestions::code_suggestion_key_remove,
            code_suggestions::code_suggestion_models,
            code_suggestions::code_suggestion_test,
            code_suggestions::code_suggestion_ask,
            code_suggestions::code_suggestion_cancel,
            connections::connections_list,
            connections::connection_connect,
            connections::connection_test,
            connections::connection_disconnect,
            connections::linear::events::linear_people,
            connections::slack::slack_channels,
            connections::slack::slack_people,
            connections::linear::linear_teams,
            connections::linear::linear_issues,
            connections::linear::linear_issues_read,
            git::pull_requests::pr_repos,
            git::pull_requests::pr_list,
            git::pull_requests::pr_view,
            git::pull_requests::pr_files,
            git::pull_requests::pr_file_text,
            git::pull_requests::pr_states,
            git::pull_requests::pr_labels,
            git::pull_requests::pr_reviewer_candidates,
            git::pull_requests::pr_action,
            git::source_control::git_tool_status,
            git::source_control::scm_provider_status,
            simulators::simulator_tools,
            simulators::simulator_devices,
            simulators::simulator_open,
            simulators::simulator_wait_booted,
            simulators::simulator_shutdown,
            simulators::simulator_erase,
            simulators::engine::simulator_engine,
            simulators::engine::simulator_screenshot_url,
            skills::skills_scan,
            skills::skills_unwatch,
            skills::skills_delete,
            skills::skills_undo_delete,
            skills::skills_inspect,
            skills::skills_install,
            skills::skills_discard,
            hub::hub_agents,
            hub::hub_sync_check,
            hub::hub_sync_plan,
            hub::hub_mcp_plan,
            hub::hub_sync_apply,
            hub::hub_files,
            hub::hub_read,
            hub::hub_version,
            hub::hub_write,
            hub::hub_restore,
            hub::hub_skill_files,
            hub::hub_skill_create,
            hub::hub_hook_test,
            hub::hub_hooks_off,
            hub::hub_hooks_off_set,
            hub::hub_mcp_list,
            hub::hub_watch,
            hub::hub_unwatch,
            workspace::projects::project_icon,
            workspace::projects::image_data_url,
            workspace::preview::preview_read,
            workspace::preview::preview_open,
            workspace::preview::preview_export,
            workspace::projects::scratch_dir,
            workspace::projects::scratch_remove,
            workspace::projects::save_project_icon,
            workspace::projects::read_project_icon,
            workspace::projects::remove_project_icon,
            app::store::load_state,
            app::store::state_was_kept,
            app::store::save_state,
            app::store::backup_state,
            app::store::keep_old_state,
            app::store::saved_prompts_export,
            agents::title::thread_title,
            agents::oneshot::agent_run,
            agents::oneshot::agent_cancel,
            agents::host::session_open,
            agents::host::session_send,
            agents::host::session_interrupt,
            agents::host::session_set_options,
            agents::host::agent_answer_approval,
            agents::host::agent_answer_question,
            agents::attachments::agent_inspect_paths,
            agents::host::session_rewind,
            agents::host::session_fork,
            agents::host::session_side_question,
            agents::host::session_guess_next_prompt,
            agents::host::session_stop_guess,
            agents::host::session_move_account,
            agents::handoff::handoff_build,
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
            providers::updates::cli_updates_check,
            providers::updates::cli_update_skip,
            providers::accounts::accounts_detect,
            providers::accounts::account_inspect,
            providers::usage::usage_read,
            providers::usage::dashboard::usage_dashboard,
            cli_history::cli_history_search,
            cli_history::cli_history_transcript,
            cli_history::cli_history_watch,
            cli_history::cli_history_unwatch,
            automation::limit_resume::limit_resume_set,
            automation::limit_resume::limit_resume_clear,
            git::snapshots::snapshot_take,
            git::snapshots::snapshot_restore,
            git::snapshots::snapshots_prune,
            git::turn_changes::snapshot_take_end,
            git::turn_changes::snapshot_diff,
            git::turn_changes::snapshot_patch,
            git::worktrees::worktree_create,
            git::worktrees::worktree_from_parent,
            git::worktrees::worktree_merge_into_parent,
            git::worktrees::worktree_unmerged,
            git::worktrees::worktree_cleanup,
            git::worktrees::worktree_usage,
            git::worktrees::worktree_bring_back,
            git::worktrees::worktree_state,
            git::worktrees::worktree_merge,
            git::worktrees::worktree_remove,
            git::worktrees::worktree_list,
            voice::voice_models,
            voice::voice_model_remove,
            voice::voice_model_download,
            voice::voice_download_status,
            voice::voice_download_cancel,
            voice::voice_microphones,
            voice::voice_microphone_test,
            voice::voice_dictation_start,
            voice::voice_dictation_stop,
            voice::voice_dictation_cancel,
            voice::anywhere::dictate_anywhere_set,
            voice::anywhere::dictate_anywhere_info,
            voice::anywhere::dictated_text_taken,
            voice::anywhere::voice_pill_watch,
            voice::anywhere::voice_pill_seen,
            voice::anywhere::voice_pill_stop,
            voice::anywhere::voice_pill_copy,
            voice::anywhere::voice_pill_cancel,
            terminal::terminal_open,
            terminal::terminal_write,
            terminal::terminal_resize,
            terminal::terminal_close,
            terminal::history::history_suggest,
            terminal::history::history_clear,
            workspace::search::search_start,
            workspace::search::search_cancel,
            workspace::places::places_read,
            workspace::symbols::symbols_search,
            workspace::symbols::symbols_in_text,
            workspace::replace::replace_start,
            workspace::replace::replace_cancel,
            workspace::replace::replace_preview,
            workspace::replace::find_in_text,
            workspace::replace::replace_in_text,
            workspace::server_edits::edits_prepare,
            workspace::edits::edits_apply,
            workspace::edits::edits_undo,
            workspace::edits::edits_forget,
            workspace::edits::edits_recent,
            automation::scheduler::scheduler_sync,
            automation::scheduler::scheduler_sync_triggers,
            automation::scheduler::schedule_preview,
            automation::files::schedule_dir,
            automation::files::schedule_files,
            automation::files::schedule_write_instructions,
            automation::files::schedule_resolve_proposal,
            automation::files::schedule_finish_draft,
            automation::files::schedule_remove,
            automation::files::schedule_import_list,
            automation::events::automation_sync,
            automation::events::automation_events_take,
            automation::events::automation_events_done,
            automation::events::automation_status,
            automation::events::automation_token_new,
            automation::events::automation_prompt,
            automation::events::automation_rules,
            automation::events::automation_test_event,
            automation::check::automation_check,
            jobs::check::job_check_run,
            jobs::check::job_check_stop,
            jobs::suggest::job_check_suggest,
            jobs::changes::job_changes,
            jobs::changes::job_is_on_base,
            jobs::changes::job_review_open,
            jobs::changes::job_review_close,
            jobs::work::job_commit,
            jobs::work::job_start,
            jobs::work::job_holds,
            jobs::work::job_fingerprint,
            jobs::risk::job_risk,
            jobs::reports::job_report_save,
            jobs::reports::job_report_read,
            jobs::reports::job_report_remove,
            jobs::land::job_land_look,
            jobs::land::job_land_update,
            jobs::land::job_land_move,
            jobs::land::job_land_recover,
            jobs::land::job_land_undo,
            jobs::land::job_landing_start,
            jobs::land::job_landing_refresh,
            jobs::land::job_branch_delete,
            jobs::land::job_commits,
            jobs::diff::job_diff_files,
            jobs::diff::job_file_at,
            automation::allow::automation_rule_offers,
            automation::allow::automation_allow_always,
            automation::allow::automation_rule_remove,
            automation::allow::automation_rules_clear,
            automation::agent::automation_propose,
            automation::agent::automation_proposal_answer,
            system::power::power_keep_awake,
            system::power::power_on_battery,
            system::activity::activity_read,
            system::activity::activity_ports,
            system::activity::activity_stop,
            system::activity::activity_close,
            system::permissions::permissions_list,
            system::permissions::permission_request,
            system::permissions::permission_open_settings,
            app::menu::app_set_quit_mode,
            app::menu::app_quit,
            app::notifications::notification_sound_play,
            app::notifications::notification_permission,
            app::notifications::notification_settings_open,
            app::updates::app_about,
            app::updates::update_check,
            app::updates::update_download,
            app::updates::update_install,
            app::menu::menu_set,
            app::tray::tray_set,
            app::window::window_close,
            app::window::window_show,
            app::window::ide_window_open,
            app::window::ide_window_reveal,
            app::window::window_show_settings,
            app::window::window_show_page,
            memory::memory_configure,
            memory::memory_set_access,
            memory::memory_check_asked,
            memory::memory_closed_inside,
            memory::memory_vault,
            memory::memory_notes,
            memory::memory_project_folders,
            memory::memory_delete,
            memory::memory_undo,
            memory::memory_create,
            memory::memory_save,
            memory::memory_move,
            memory::memory_follow_rename,
            memory::memory_turn_back,
            memory::memory_graph,
            memory::memory_backlinks,
            memory::memory_resolve,
            memory::memory_link,
            memory::memory_changes,
            memory::memory_undo_change,
            memory::memory_curate,
            memory::memory_draft_soul,
            memory::memory_save_soul,
            bots::bots_list,
            bots::bots_create,
            bots::bots_update,
            bots::bots_set_paused,
            bots::bots_delete,
            bots::bots_files,
            bots::bots_folder_restore,
            bots::bots_read_file,
            bots::bots_write_file,
            bots::bots_skill_add,
            bots::bots_skill_remove,
            bots::bots_package,
            bots::bots_package_write,
            bots::bots_package_read,
            bots::bots_package_fetch,
            bots::bots_trigger_create,
            bots::bots_pull_request_repo,
            bots::bots_trigger_update,
            bots::bots_trigger_approve,
            bots::bots_starter_drop,
            bots::look::bots_look_state,
            bots::tool_args::bots_trigger_args,
            bots::bots_trigger_set_enabled,
            bots::bots_trigger_delete,
            bots::bots_access_save,
            bots::github::bots_github_status,
            bots::github::bots_github_check_now,
            bots::github::bots_activity,
            bots::github::bots_requests_take,
            bots::github::bots_requests_done,
            bots::github::bots_trigger_test,
            bots::github::bots_github_queued,
            bots::github::bots_github_reply,
            bots::services::bots_service_status,
            bots::services::bots_service_requests,
            bots::services::bots_service_requests_done,
            bots::services::bots_service_requests_known,
            bots::services::bots_service_reply,
            bots::work::bots_work_end,
            remote::remote_status,
            remote::remote_configure,
            remote::remote_pair_start,
            remote::remote_pair_cancel,
            remote::remote_pair_answer,
            remote::remote_revoke,
            remote::remote_reset_key,
            remote::remote_attach,
            orchestration::threads_attach,
            orchestration::threads_reply,
            orchestration::threads_plan,
            orchestration::threads_result,
            orchestration::threads_approval,
            orchestration::threads_approve,
            orchestration::threads_check,
            remote::remote_reply,
            remote::remote_publish,
            remote::remote_push,
            remote::remote_file_list,
            remote::remote_file_read,
            remote::remote_file_write,
            remote::remote_file_create,
            remote::remote_file_rename,
            remote::remote_file_trash,
            remote::remote_file_transfer,
            remote::remote_files_watch,
            remote::remote_files_unwatch,
            remote::remote_project_folder,
            remote::remote_project_choices,
            remote::remote_mirror_folder,
            remote::remote_terminal_relay,
            environments::environments_list,
            environments::environments_attach,
            environments::environment_probe,
            environments::environment_pair,
            environments::environment_pair_cancel,
            environments::environment_ssh_hosts,
            environments::environment_ssh_probe,
            environments::environment_ssh_pair,
            environments::environment_rename,
            environments::environment_remove,
            environments::environment_reconnect,
            environments::environment_request,
            environments::environment_sync_out,
            environments::environment_sync_back,
            environments::environment_sync_abandon,
            environments::environment_update,
            music::music_state,
            music::music_open,
            music::music_play,
            music::music_pause,
            music::music_next,
            music::music_previous,
            music::music_seek,
            music::music_volume_set,
            music::music_shuffle_set,
            music::music_order_set,
            music::music_order_reset,
            music::music_track_set,
            music::music_defaults_set,
            music::music_folder_set,
            music::music_stop,
            music::music_cover,
        ]))
        .build(context)
        .expect("error while building tauri application")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                use tauri::Manager;
                voice::anywhere::leave(app, std::time::Duration::ZERO);
                app.state::<agents::SessionHost>().kill_servers_now();
                app.state::<lsp::LanguageServers>().kill_all_now();
                app.state::<lsp::check::Checks>().kill_all_now();
                app.state::<jobs::check::JobChecks>().kill_all_now();
                app.state::<music::Music>().quit();
                app::window::save_ide_bounds(app);
                app.state::<remote::Remote>().shutdown();
                environments::shutdown(app);
            }
            workspace::editor_state::on_run_event(app, &event);
            app::tray::on_run_event(app, event);
        });
}
