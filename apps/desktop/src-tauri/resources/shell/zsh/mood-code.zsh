builtin autoload -Uz add-zsh-hook

# Every parameter below is read with a default or set first: a user's `setopt nounset` reaches these hooks too.
__mood_code_running=

__mood_code_escape() {
  REPLY=${1-}
  REPLY=${REPLY//\\/\\\\}
  REPLY=${REPLY//;/\\x3b}
  REPLY=${REPLY//$'\n'/\\x0a}
  REPLY=${REPLY//$'\r'/\\x0d}
  REPLY=${REPLY//$'\a'/\\x07}
  REPLY=${REPLY//$'\e'/\\x1b}
}

__mood_code_precmd_first() {
  local code=$?
  if [[ -n $__mood_code_running ]]; then
    builtin printf '\e]133;D;%s;%s\a' $code $__mood_code_nonce
    __mood_code_running=
  fi
  __mood_code_escape $PWD
  builtin printf '\e]633;P;Cwd=%s;%s\a' $REPLY $__mood_code_nonce
  return $code
}

# Runs after every other precmd hook, since themes rebuild PS1 in theirs.
__mood_code_precmd_last() {
  local code=$?
  [[ $PS1 == *$'\e]133;B\a'* ]] || PS1=$'%{\e]133;A\a%}'$PS1$'%{\e]133;B\a%}'
  # zsh does not always keep RPROMPT and RPS1 in step, so the mark goes into whichever is set.
  [[ -z ${RPROMPT-} || $RPROMPT == *$'\e]633;R\a'* ]] || RPROMPT=$'%{\e]633;R\a%}'$RPROMPT
  [[ -z ${RPS1-} || $RPS1 == *$'\e]633;R\a'* ]] || RPS1=$'%{\e]633;R\a%}'$RPS1
  return $code
}

# Lines the user's own history would leave out (HISTORY_IGNORE, HIST_NO_STORE) are not recorded either.
__mood_code_preexec() {
  if [[ -n ${HISTORY_IGNORE-} && $1 == ${~HISTORY_IGNORE} ]] ||
    [[ -o hist_no_store && ( ${1%% *} == history || $1 == 'fc -l'* ) ]]; then
    builtin printf '\e]133;C;%s\a' $__mood_code_nonce
  else
    __mood_code_escape $1
    builtin printf '\e]633;E;%s;%s\a\e]133;C;%s\a' $REPLY $__mood_code_nonce $__mood_code_nonce
  fi
  __mood_code_running=1
}

precmd_functions=(__mood_code_precmd_first ${${precmd_functions-}:#__mood_code_precmd_*} __mood_code_precmd_last)
add-zsh-hook preexec __mood_code_preexec
