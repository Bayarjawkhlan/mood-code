# Mood Code starts bash with --rcfile pointing here, so this file does what a login shell would, then adds the marks.
# The marks' nonce stays a shell variable, out of the environment that commands see.
__mood_code_nonce=$MOOD_CODE_NONCE
unset MOOD_CODE_NONCE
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
    builtin printf '\e]133;D;%s;%s\a' "$code" "$__mood_code_nonce"
    __mood_code_running=
  fi
  __mood_code_escape "$PWD"
  builtin printf '\e]633;P;Cwd=%s;%s\a' "$__mood_code_reply" "$__mood_code_nonce"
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
# Returns 0 on every path: under extdebug a failing DEBUG trap skips the command.
__mood_code_preexec() {
  [ -n "$__mood_code_at_prompt" ] || return 0
  [ -n "${COMP_LINE-}" ] && return 0
  case "$BASH_COMMAND" in __mood_code_precmd_first*) return 0 ;; esac
  __mood_code_at_prompt=
  __mood_code_running=1
  local entry
  entry=$(HISTTIMEFORMAT= builtin history 1)
  # An unchanged last entry means bash kept the line out of history (ignorespace, ignoredups), so it is not recorded.
  if [ "$entry" != "$__mood_code_last_entry" ]; then
    entry=${entry#*[0-9]  }
    __mood_code_escape "$entry"
    builtin printf '\e]633;E;%s;%s\a' "$__mood_code_reply" "$__mood_code_nonce"
  fi
  builtin printf '\e]133;C;%s\a' "$__mood_code_nonce"
  return 0
}

# bash 5.1 also takes PROMPT_COMMAND as an array.
if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a"* ]]; then
  PROMPT_COMMAND=(__mood_code_precmd_first "${PROMPT_COMMAND[@]}" __mood_code_precmd_last)
else
  PROMPT_COMMAND="__mood_code_precmd_first${PROMPT_COMMAND:+; $PROMPT_COMMAND}"$'\n'"__mood_code_precmd_last"
fi

# A DEBUG trap the user already set runs first, unchanged, so it still sees the command's own $? and $_.
__mood_code_capture_trap() { __mood_code_user_debug=${2-}; }
# Command substitutions see the DEBUG trap only under functrace (set -T).
case $- in
  *T*) __mood_code_user_debug=$(trap -p DEBUG) ;;
  *) set -T; __mood_code_user_debug=$(trap -p DEBUG); set +T ;;
esac
eval "__mood_code_capture_trap ${__mood_code_user_debug#trap }"
unset -f __mood_code_capture_trap
if [ -n "$__mood_code_user_debug" ]; then
  trap -- "$__mood_code_user_debug"$'\n''__mood_code_preexec' DEBUG
else
  trap '__mood_code_preexec' DEBUG
fi
unset __mood_code_user_debug
