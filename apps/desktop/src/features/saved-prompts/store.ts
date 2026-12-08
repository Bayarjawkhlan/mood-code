import { create } from 'zustand'
import type { SavedPromptEditing, SavedPromptKind } from './types'

// The kind and the prompt being edited outlive closing, so a dialog keeps its content while it animates out.
type SavedPromptsStore = {
  picker: SavedPromptKind
  isPickerOpen: boolean
  editing: SavedPromptEditing
  // Bumped on every edit, so the form starts fresh even for the same prompt.
  editCount: number
  isEditorOpen: boolean
  openPicker: (kind: SavedPromptKind) => void
  closePicker: () => void
  edit: (editing: SavedPromptEditing) => void
  closeEditor: () => void
}

export const useSavedPrompts = create<SavedPromptsStore>()((set) => ({
  picker: 'prompt',
  isPickerOpen: false,
  editing: { prompt: null },
  editCount: 0,
  isEditorOpen: false,
  openPicker: (picker) => set({ picker, isPickerOpen: true }),
  closePicker: () => set({ isPickerOpen: false }),
  edit: (editing) => set((state) => ({ editing, editCount: state.editCount + 1, isEditorOpen: true })),
  closeEditor: () => set({ isEditorOpen: false })
}))
