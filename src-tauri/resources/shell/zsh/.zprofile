if (( ${+__mood_code_user_zdotdir} )); then ZDOTDIR=$__mood_code_user_zdotdir; else unset ZDOTDIR; fi
[[ -r ${ZDOTDIR:-$HOME}/.zprofile ]] && builtin source ${ZDOTDIR:-$HOME}/.zprofile
if (( ${+ZDOTDIR} )); then __mood_code_user_zdotdir=$ZDOTDIR; else unset __mood_code_user_zdotdir; fi
ZDOTDIR=$__mood_code_zdotdir
