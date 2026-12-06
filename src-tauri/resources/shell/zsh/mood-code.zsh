builtin autoload -Uz add-zsh-hook

__mood_code_escape() {
  REPLY=${1//\\/\\\\}
  REPLY=${REPLY//;/\\x3b}
  REPLY=${REPLY//$'\n'/\\x0a}
  REPLY=${REPLY//$'\r'/\\x0d}
  REPLY=${REPLY//$'\a'/\\x07}
  REPLY=${REPLY//$'\e'/\\x1b}
}

__mood_code_precmd_first() {
  local code=$?
  if [[ -n $__mood_code_running ]]; then
    builtin printf '\e]133;D;%s\a' $code
    __mood_code_running=
  fi
  __mood_code_escape $PWD
  builtin printf '\e]633;P;Cwd=%s\a' $REPLY
  return $code
}

# Runs after every other precmd hook, since themes rebuild PS1 in theirs.
__mood_code_precmd_last() {
  local code=$?
  [[ $PS1 == *$'\e]133;B\a'* ]] || PS1=$'%{\e]133;A\a%}'$PS1$'%{\e]133;B\a%}'
  return $code
}

__mood_code_preexec() {
  __mood_code_escape $1
  builtin printf '\e]633;E;%s\a\e]133;C\a' $REPLY
  __mood_code_running=1
}

precmd_functions=(__mood_code_precmd_first ${precmd_functions:#__mood_code_precmd_*} __mood_code_precmd_last)
add-zsh-hook preexec __mood_code_preexec
