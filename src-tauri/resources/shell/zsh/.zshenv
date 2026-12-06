# Mood Code points ZDOTDIR here; each file runs the user's own file of the same name, at top level so its
# typeset and setopt calls stay global, with ZDOTDIR set as the user had it.
# The marks' nonce stays a shell variable, out of the environment that commands see.
__mood_code_nonce=$MOOD_CODE_NONCE
unset MOOD_CODE_NONCE
__mood_code_zdotdir=$ZDOTDIR
if (( ${+MOOD_CODE_USER_ZDOTDIR} )); then
  ZDOTDIR=$MOOD_CODE_USER_ZDOTDIR
  unset MOOD_CODE_USER_ZDOTDIR
else
  unset ZDOTDIR
fi
[[ -r ${ZDOTDIR:-$HOME}/.zshenv ]] && builtin source ${ZDOTDIR:-$HOME}/.zshenv
if (( ${+ZDOTDIR} )); then __mood_code_user_zdotdir=$ZDOTDIR; else unset __mood_code_user_zdotdir; fi
ZDOTDIR=$__mood_code_zdotdir
