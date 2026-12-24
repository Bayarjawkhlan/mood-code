import type { AgentKind, ConnectionService, McpRow, ScmProviderStatus } from '@/lib/ipc'
import type { BotTemplate, Connector, ConnectorState } from './types'

type McpConnector = Exclude<Connector, 'github'>

// By name, or by the address or package a server is started with.
const PATTERNS: Record<McpConnector, RegExp> = {
  slack: /slack/i,
  linear: /linear/i,
  google:
    /gmail|gsuite|workspace[-_]?mcp|google[-_. ]?(?:workspace|calendar|mail|drive)|(?:gmail|calendar)mcp|^google$/i
}

export type ConnectorFacts = {
  github: ScmProviderStatus | null
  servers: ReadonlyArray<McpRow> | null
  agent: AgentKind | null
  // The services Mood Code itself is connected to; null until that is known.
  connected: ReadonlyArray<ConnectionService> | null
}

const hasServer = (connector: McpConnector, servers: ReadonlyArray<McpRow>, agent: AgentKind | null) =>
  servers.some(
    (row) =>
      row.state !== 'error' &&
      row.entries.some(
        (entry) =>
          entry.agent === agent &&
          [row.name, entry.server.url, entry.server.command, ...entry.server.args].some(
            (text) => text !== null && PATTERNS[connector].test(text)
          )
      )
  )

// Through Mood Code's own connection a bot is asked and answers. Reading around in the service takes an MCP server.
export const isConnectedOnly = (connector: Connector, facts: ConnectorFacts) =>
  isOwnConnection(connector, facts) &&
  !(facts.servers && connector !== 'github' && hasServer(connector, facts.servers, facts.agent))

const isOwnConnection = (connector: Connector, { connected }: ConnectorFacts) =>
  connected !== null && connected.some((service) => service === connector)

export const connectorState = (connector: Connector, facts: ConnectorFacts): ConnectorState => {
  const { github, servers, agent } = facts
  if (isOwnConnection(connector, facts)) return 'ready'
  if (connector === 'github') {
    if (!github) return 'checking'
    return github.state.type === 'signedIn' ? 'ready' : 'missing'
  }
  if (!servers) return 'checking'
  return hasServer(connector, servers, agent) ? 'ready' : 'missing'
}

export const needsSetup = (template: Pick<BotTemplate, 'connectors'>, known: ConnectorFacts) =>
  template.connectors.some((connector) => connectorState(connector, known) === 'missing')
