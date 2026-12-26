import { View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { MAX_REVIEW_NOTE_LINES } from '@mood-code/protocol'
import Animated from 'react-native-reanimated'

import { Button } from '@/components/button'
import { Glass, GlassCircle } from '@/components/glass'
import { Txt } from '@/components/text'
import { linesLabel } from '@/features/notes/labels'
import { type NoteRange, rangeTooLong } from '@/features/notes/utils'
import { appear, disappear } from '@/lib/motion'
import { RADIUS } from '@/theme/identity'

// Past this the button leaves no room for the lines.
const MAX_SCALE = 1.2

type Props = { range: NoteRange; onWrite: () => void; onClear: () => void }

export function SelectionBar({ range, onWrite, onClear }: Props) {
  const { t } = useLingui()
  const tooLong = rangeTooLong(range)
  return (
    <Animated.View entering={appear} exiting={disappear}>
      <Glass style={{ borderRadius: RADIUS }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 8 }}>
          <GlassCircle icon='close' size={36} label={t`Clear the selection`} onPress={onClear} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Txt variant='meta' weight='medium' numberOfLines={1} maxFontSizeMultiplier={MAX_SCALE}>
              {linesLabel(t, range)}
            </Txt>
            <Txt
              variant='caption'
              tone={tooLong ? 'danger' : 'secondary'}
              numberOfLines={2}
              maxFontSizeMultiplier={MAX_SCALE}
            >
              {tooLong ? t`Too long: ${MAX_REVIEW_NOTE_LINES} lines at most` : t`Tap another line for a range`}
            </Txt>
          </View>
          <View style={{ alignSelf: 'center' }}>
            <Button label={t`Write note`} kind='primary' fill disabled={tooLong} onPress={onWrite} />
          </View>
        </View>
      </Glass>
    </Animated.View>
  )
}
