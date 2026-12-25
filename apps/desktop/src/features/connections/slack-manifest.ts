// Rust checks for the same scopes in src-tauri/src/connections/slack/mod.rs.
export const SLACK_SCOPES = [
  'app_mentions:read',
  'channels:history',
  'channels:read',
  'chat:write',
  'groups:history',
  'groups:read',
  'reactions:write',
  'users:read'
]

const MANIFEST = {
  display_information: {
    name: 'Mood Code',
    description: 'Ask your Mood Code bots for work. They run on your own computer.'
  },
  features: { bot_user: { display_name: 'Mood Code', always_online: false } },
  oauth_config: { scopes: { bot: SLACK_SCOPES } },
  settings: {
    event_subscriptions: { bot_events: ['app_mention'] },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false
  }
}

export const slackManifest = () => JSON.stringify(MANIFEST, null, 2)

export const SLACK_APPS_URL = 'https://api.slack.com/apps'

export const slackCreateUrl = () =>
  `${SLACK_APPS_URL}?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(MANIFEST))}`
