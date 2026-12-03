# 0002. Build from scratch instead of forking

- Date: 2026-12-04
- Status: Accepted

## Context

Similar open-source apps exist (crynta/terax-ai, l0ng-ai/openidea, Zed, T3 Code).

## Decision

Build Mood Code from scratch with its own structure. Do not fork any of them. Terax is Apache-2.0, so single pieces
(PTY handling, file search) may be copied with attribution. Zed is not forked: its editor renders with GPUI, not HTML,
so it cannot be embedded in a webview, and its editor crates are GPL-3.0.

## Why

A fork inherits another project's structure and roadmap. The goal is a Zed-like editing feel inside a T3 Code-like
harness, which none of them is on its own.

## Cost

Everything (editor integration, terminal, LSP) is built here. Copied code keeps its licence header and attribution.
