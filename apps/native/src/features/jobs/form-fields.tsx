import { useState } from 'react'

import { ActivityIndicator, Alert, Pressable, View } from 'react-native'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import {
  type JobKind,
  MAX_JOB_IMAGES,
  MAX_JOB_POINT_CHARS,
  MAX_JOB_TEXT_CHARS,
  MAX_JOB_TITLE_CHARS,
  type ModelPick
} from '@mood-code/protocol'

import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { ProjectIcon } from '@/components/project-icon'
import { Txt } from '@/components/text'
import { errorMessage } from '@/connection/session'
import { Thumbnail } from '@/features/chat/thumbnail'
import { type FormPoint, type JobForm, canAddPoint } from '@/features/jobs/form'
import { AddRow, Field, MenuValue, Setting, SwitchValue } from '@/features/jobs/form-parts'
import { Label } from '@/features/jobs/sheet'
import type { JobOptions } from '@/features/jobs/use-options'
import { ModelMenu } from '@/features/threads/model-menu'
import { type ImageSource, MAX_IMAGE_BYTES, imageBytes, pickImages } from '@/lib/pick-images'
import { useJobs } from '@/stores/jobs'
import { useThreads } from '@/stores/threads'
import { useTheme } from '@/theme/use-theme'

const SOURCES: readonly ImageSource[] = ['library', 'camera', 'files']

let pointCount = 0
const newPoint = (text = ''): FormPoint => ({ key: `new-${++pointCount}`, text })

type Change = (patch: Partial<JobForm>) => void

type ProjectChoiceProps = { projectId: string | null; localOnly?: boolean; onChoose: (id: string) => void }

export function ProjectChoice({ projectId, localOnly = false, onChoose }: ProjectChoiceProps) {
  const { t } = useLingui()
  const projects = useThreads((state) => state.projects)
  const project = projects.find((one) => one.id === projectId)
  return (
    <MenuValue
      label={t`Project`}
      value={project?.name ?? t`Pick a project`}
      leading={project ? <ProjectIcon project={project} size={14} /> : null}
      options={projects
        .filter((one) => (!one.archived && !one.hidden && !(localOnly && one.environmentName)) || one.id === projectId)
        .map((one) => ({ id: one.id, label: one.name }))}
      selected={projectId}
      onChoose={onChoose}
    />
  )
}

function Images({ form, onChange }: { form: JobForm; onChange: Change }) {
  const theme = useTheme()
  const { t } = useLingui()
  const [attaching, setAttaching] = useState(false)
  const { images } = form
  const room = MAX_JOB_IMAGES - images.length

  const attach = async (source: ImageSource) => {
    setAttaching(true)
    try {
      const picked = await pickImages(source, room)
      if (!picked || picked.length === 0) return
      const next = [...images, ...picked]
      if (imageBytes(next) > MAX_IMAGE_BYTES) {
        Alert.alert(t`Too much to send`, t`Those images are too large to send together. Choose fewer.`)
        return
      }
      onChange({ images: next })
    } catch (error) {
      Alert.alert(t`Could not attach the photo`, errorMessage(error))
    } finally {
      setAttaching(false)
    }
  }

  const actions: MenuAction[] = [
    { id: 'library', title: t`Photo Library`, image: 'photo.on.rectangle' },
    { id: 'camera', title: t`Take Photo`, image: 'camera' },
    { id: 'files', title: t`Choose Files`, image: 'folder' }
  ]
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, paddingHorizontal: 17 }}>
      {images.map((image) => (
        <Thumbnail
          key={image.uri}
          image={image}
          onRemove={() => onChange({ images: images.filter((one) => one.uri !== image.uri) })}
        />
      ))}
      {attaching ? <ActivityIndicator color={theme.textSecondary} style={{ height: 44, width: 44 }} /> : null}
      {room > 0 && !attaching ? (
        <MenuView
          title={t`Add images`}
          actions={actions}
          colorScheme={theme.scheme}
          onPressAction={({ nativeEvent }) => {
            const source = SOURCES.find((candidate) => candidate === nativeEvent.event)
            if (source) void attach(source)
          }}
        >
          <View
            accessible
            accessibilityRole='button'
            accessibilityLabel={t`Add images`}
            style={{ height: 44, paddingHorizontal: 6, flexDirection: 'row', alignItems: 'center', gap: 8 }}
          >
            <Icon name='photo' size={16} color={theme.tint} />
            <Txt variant='meta' tone='tint'>{t`Add images`}</Txt>
          </View>
        </MenuView>
      ) : null}
    </View>
  )
}

function Points({ form, onChange }: { form: JobForm; onChange: Change }) {
  const theme = useTheme()
  const { t } = useLingui()
  const { points } = form
  return (
    <GroupCard>
      {points.map(({ key, text }, index) => {
        const number = index + 1
        return (
          <View key={key}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <View style={{ flex: 1 }}>
                <Field
                  plain
                  label={t`Point ${number}`}
                  value={text}
                  placeholder={t`The tests pass`}
                  maxLength={MAX_JOB_POINT_CHARS}
                  autoFocus={text === '' && key.startsWith('new-')}
                  onChangeText={(next) =>
                    onChange({ points: points.map((point) => (point.key === key ? { ...point, text: next } : point)) })
                  }
                />
              </View>
              <Pressable
                onPress={() => onChange({ points: points.filter((point) => point.key !== key) })}
                accessibilityRole='button'
                accessibilityLabel={t`Remove point ${number}`}
                style={({ pressed }) => ({
                  width: 44,
                  height: 44,
                  alignItems: 'center',
                  justifyContent: 'center',
                  opacity: pressed ? 0.5 : 1
                })}
              >
                <Icon name='minusCircle' size={18} color={theme.textSecondary} />
              </Pressable>
            </View>
            <View style={{ height: 0.5, backgroundColor: theme.separator, marginLeft: 14 }} />
          </View>
        )
      })}
      {canAddPoint(form) ? (
        <AddRow label={t`Add a point`} onPress={() => onChange({ points: [...points, newPoint()] })} />
      ) : null}
    </GroupCard>
  )
}

type Props = { form: JobForm; options: JobOptions; isNew: boolean; canEditText?: boolean; onChange: Change }

export function JobFormFields({ form, options, isNew, canEditText = true, onChange }: Props) {
  const { t } = useLingui()
  const { recipes, kinds, providers } = options
  const usualReview = useJobs(
    (state) => state.board?.projects.find((project) => project.projectId === form.projectId)?.review ?? false
  )
  const recipe = recipes.find((one) => one.id === form.recipe)
  const kind = kinds.find((one) => one.kind === form.kind)
  const usual = t`The usual one`
  const autoOption = isNew ? [{ id: '', label: t`Let Mood Code choose` }] : []

  return (
    <>
      <View style={{ paddingHorizontal: 17, gap: 10 }}>
        <Field
          label={t`Title`}
          value={form.title}
          placeholder={t`What should be done?`}
          maxLength={MAX_JOB_TITLE_CHARS}
          autoFocus={isNew && form.title === ''}
          submitBehavior='blurAndSubmit'
          returnKeyType='done'
          onChangeText={(title) => onChange({ title: title.replace(/\n/g, ' ') })}
        />
        {canEditText ? (
          <Field
            tall
            label={t`Description`}
            value={form.text}
            placeholder={t`What to build and what to keep in mind, in Markdown.`}
            maxLength={MAX_JOB_TEXT_CHARS}
            onChangeText={(text) => onChange({ text })}
          />
        ) : (
          <Txt variant='caption' tone='secondary'>
            {t`Its description is too long to change here. Change it on the computer.`}
          </Txt>
        )}
      </View>
      {isNew ? (
        <View style={{ paddingTop: 8 }}>
          <Images form={form} onChange={onChange} />
        </View>
      ) : null}

      <Label>{t`Settings`}</Label>
      <GroupCard>
        <Setting
          label={t`Project`}
          separator
          trailing={<ProjectChoice projectId={form.projectId} onChoose={(projectId) => onChange({ projectId })} />}
        />
        <Setting
          label={t`Kind`}
          hint={kind?.hint}
          separator
          trailing={
            <MenuValue
              label={t`Kind`}
              value={kind?.label ?? t`Let Mood Code choose`}
              options={[...autoOption, ...kinds.map((one) => ({ id: one.kind as string, label: one.label }))]}
              selected={form.kind ?? ''}
              onChoose={(id) => onChange({ kind: id === '' ? null : (id as JobKind) })}
            />
          }
        />
        <Setting
          label={t`Recipe`}
          hint={recipe?.hint}
          separator
          trailing={
            <MenuValue
              label={t`Recipe`}
              value={recipe?.label ?? t`Let Mood Code choose`}
              options={[...autoOption, ...recipes.map((one) => ({ id: one.id, label: one.label }))]}
              selected={form.recipe ?? ''}
              onChoose={(id) => onChange({ recipe: id === '' ? null : id })}
            />
          }
        />
        <Setting
          label={t`Review`}
          hint={t`Another agent reads the change before you do.`}
          wrap={false}
          separator
          trailing={
            <SwitchValue
              label={t`Review`}
              value={form.review ?? usualReview}
              onValueChange={(review) => onChange({ review })}
            />
          }
        />
        <Setting
          label={t`Agent`}
          trailing={
            <ModelMenu
              title={t`Agent and model`}
              quiet
              providers={providers}
              pick={form.choice}
              usual={{ label: usual, onPick: () => onChange({ choice: null }) }}
              onPick={(choice: ModelPick) => onChange({ choice })}
            />
          }
        />
      </GroupCard>

      <Label hint={t`The agent has to answer each point with proof when it hands in.`}>{t`Done when`}</Label>
      <Points form={form} onChange={onChange} />
    </>
  )
}
