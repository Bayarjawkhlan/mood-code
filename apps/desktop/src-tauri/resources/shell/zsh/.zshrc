if (( ${+__mood_code_user_zdotdir} )); then ZDOTDIR=$__mood_code_user_zdotdir; else unset ZDOTDIR; fi
# /etc/zshrc derives HISTFILE from ZDOTDIR, which pointed here while it ran.
[[ ${HISTFILE-} == $__mood_code_zdotdir/.zsh_history ]] && HISTFILE=${ZDOTDIR:-$HOME}/.zsh_history
[[ -r ${ZDOTDIR:-$HOME}/.zshrc ]] && builtin source ${ZDOTDIR:-$HOME}/.zshrc
builtin source $__mood_code_zdotdir/mood-code.zsh
unset __mood_code_zdotdir __mood_code_user_zdotdir
# ZDOTDIR is left as the user's own, so zsh reads their .zlogin next.
