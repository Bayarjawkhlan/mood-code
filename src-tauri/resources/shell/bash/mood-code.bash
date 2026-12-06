# Mood Code starts bash with --rcfile pointing here, so this file does what a login shell would, then adds the marks.
if [ -r /etc/profile ]; then . /etc/profile; fi
if [ -r ~/.bash_profile ]; then . ~/.bash_profile
elif [ -r ~/.bash_login ]; then . ~/.bash_login
elif [ -r ~/.profile ]; then . ~/.profile
fi

__mood_code_escape() {
  __mood_code_reply=${1//\\/\\\\}
  __mood_code_reply=${__mood_code_reply//;/\\x3b}
  __mood_code_reply=${__mood_code_reply//$'\n'/\\x0a}
  __mood_code_reply=${__mood_code_reply//$'\r'/\\x0d}
  __mood_code_reply=${__mood_code_reply//$'\a'/\\x07}
  __mood_code_reply=${__mood_code_reply//$'\e'/\\x1b}
}

__mood_code_running=
__mood_code_at_prompt=
__mood_code_last_entry=

__mood_code_precmd_first() {
  local code=$?
  __mood_code_at_prompt=
  if [ -n "$__mood_code_running" ]; then
    builtin printf '\e]133;D;%s\a' "$code"
    __mood_code_running=
  fi
  __mood_code_escape "$PWD"
  builtin printf '\e]633;P;Cwd=%s\a' "$__mood_code_reply"
  return $code
}

__mood_code_precmd_last() {
  local code=$?
  case "$PS1" in
    *$'\e]133;B\a'*) ;;
    *) PS1='\['$'\e]133;A\a''\]'"$PS1"'\['$'\e]133;B\a''\]' ;;
  esac
  __mood_code_last_entry=$(HISTTIMEFORMAT= builtin history 1)
  __mood_code_at_prompt=1
  return $code
}

# bash 3.2 has no preexec hook, so the first DEBUG trap after the prompt stands in for it.
__mood_code_preexec() {
  [ -n "$__mood_code_at_prompt" ] || return
  [ -n "$COMP_LINE" ] && return
  case "$BASH_COMMAND" in __mood_code_precmd_first*) return ;; esac
  __mood_code_at_prompt=
  __mood_code_running=1
  local entry
  entry=$(HISTTIMEFORMAT= builtin history 1)
  # An unchanged last entry means bash kept the line out of history (ignorespace, ignoredups), so it is not recorded.
  if [ "$entry" != "$__mood_code_last_entry" ]; then
    entry=${entry#*[0-9]  }
    __mood_code_escape "$entry"
    builtin printf '\e]633;E;%s\a' "$__mood_code_reply"
  fi
  builtin printf '\e]133;C\a'
}

PROMPT_COMMAND="__mood_code_precmd_first${PROMPT_COMMAND:+; $PROMPT_COMMAND}"$'\n'"__mood_code_precmd_last"
trap '__mood_code_preexec' DEBUG
