import type { FormEventHandler } from 'react';
import { memo, useRef, useState, useMemo, useCallback, useEffect } from 'react';
import invariant from 'tiny-invariant';
import { motion } from 'motion/react';
import { FiCheck, FiEdit2, FiRotateCcw, FiTrash2 } from 'react-icons/fi';
import useTranslation from '../hooks/useTranslation';

import type { SegmentTags } from '../types';
import { segmentTagsSchema } from '../types';
import CopyClipboardButton from './CopyClipboardButton';
import { errorToast } from '../swal';
import TextInput from './TextInput';
import Button from './Button';
import mainApi from '../mainApi';
import styles from './TagEditor.module.css';


const iconButtonStyle = { width: '2rem', padding: 0 };

const emptyObject = {};

function TagEditor({ existingTags = emptyObject, customTags = emptyObject, editingTag, setEditingTag, onTagsChange, onTagReset, addTagTitle }: {
  existingTags?: SegmentTags,
  customTags?: SegmentTags | undefined,
  editingTag: string | undefined,
  setEditingTag: (v: string | undefined) => void,
  onTagsChange: (keyValues: Record<string, string>) => void,
  onTagReset: (tag: string) => void,
  addTagTitle: string,
}) {
  const { t } = useTranslation();
  const ref = useRef<HTMLInputElement>(null);

  const [editingTagVal, setEditingTagVal] = useState<string>();
  const [newTagKey, setNewTagKey] = useState<string>();
  const [newTagKeyInput, setNewTagKeyInput] = useState<string>('');

  const newTagKeyInputError = useMemo(() => !!newTagKeyInput && newTagKeyInput.includes('='), [newTagKeyInput]);

  const effectiveTags = useMemo(() => ({
    ...existingTags,
    ...customTags,
    ...(newTagKey && { [newTagKey]: '' }),
  }), [customTags, existingTags, newTagKey]);

  const onResetClick = useCallback(() => {
    invariant(editingTag != null);
    onTagReset(editingTag);
    setEditingTag(undefined);
    setNewTagKey(undefined);
  }, [editingTag, onTagReset, setEditingTag]);

  const onPasteClick = useCallback(async () => {
    const text = await mainApi.readClipboardText();
    try {
      const json = JSON.parse(text);
      const newTags = segmentTagsSchema.parse(json);
      onTagsChange(newTags);
    } catch (e) {
      if (e instanceof Error) errorToast(e.message);
    }
  }, [onTagsChange]);

  const saveTag = useCallback(() => {
    invariant(editingTag != null);
    invariant(editingTagVal != null);
    const editingValTransformed = editingTag === 'language' ? editingTagVal.toLowerCase() : editingTagVal;
    onTagsChange({ [editingTag]: editingValTransformed });
    setEditingTag(undefined);
  }, [editingTag, editingTagVal, onTagsChange, setEditingTag]);

  // Escape in a value takes back what was typed, and the dialog stays open. On the window, before the dialog hears it.
  useEffect(() => {
    if (editingTag == null) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || document.activeElement !== ref.current) return;
      e.preventDefault();
      e.stopPropagation();
      setNewTagKey(undefined);
      setEditingTag(undefined);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [editingTag, setEditingTag]);

  const onEditClick = useCallback((tag?: string) => {
    if (newTagKey) {
      saveTag();
      setNewTagKey(undefined);
    } else if (editingTag != null) {
      if (editingTagVal !== existingTags[editingTag]) {
        saveTag();
      } else { // If not actually changed, no need to update
        onResetClick();
      }
    } else {
      setEditingTag(tag);
      setEditingTagVal(tag && String(effectiveTags[tag]));
    }
  }, [editingTag, editingTagVal, existingTags, effectiveTags, newTagKey, onResetClick, saveTag, setEditingTag]);

  const onSubmit = useCallback<FormEventHandler<HTMLFormElement>>((e) => {
    e.preventDefault();
    onEditClick();
  }, [onEditClick]);

  const add = useCallback(() => {
    if (newTagKey || editingTag != null) {
      // save any unsaved edit
      onEditClick();
      return;
    }

    if (!newTagKeyInput || newTagKeyInputError || Object.keys(effectiveTags).includes(newTagKeyInput)) return;
    setEditingTag(newTagKeyInput);
    setEditingTagVal('');
    setNewTagKey(newTagKeyInput);
    setNewTagKeyInput('');
  }, [editingTag, effectiveTags, newTagKey, newTagKeyInput, newTagKeyInputError, onEditClick, setEditingTag]);

  const onAddSubmit = useCallback<FormEventHandler<HTMLFormElement>>((e) => {
    e.preventDefault();
    add();
  }, [add]);

  useEffect(() => {
    ref.current?.focus();
  }, [editingTag]);

  const canAdd = !newTagKey && (editingTag == null || effectiveTags[editingTag] == null);

  return (
    <>
      <div className={styles['tags']}>
        {Object.keys(effectiveTags).map((tag) => {
          const editingThis = tag === editingTag;
          const thisTagCustom = customTags[tag] != null;
          const thisTagNew = existingTags[tag] == null;
          const value = effectiveTags[tag] ? String(effectiveTags[tag]) : undefined;

          return (
            <motion.div
              className={styles['tag']}
              transition={{ duration: 0.2 }}
              layout="position"
              key={tag}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
            >
              <div className={styles['name']}>{tag}</div>

              {editingThis ? (
                <form className={styles['edit']} onSubmit={onSubmit}>
                  <TextInput ref={ref} aria-label={tag} placeholder={t('Enter value')} value={editingTagVal || ''} onChange={(e) => setEditingTagVal(e.target.value)} style={{ textTransform: editingTag === 'language' ? 'lowercase' : undefined }} />
                </form>
              ) : (
                <div className={[styles['value'], ...(thisTagCustom ? [styles['valueCustom']] : []), ...(value == null ? [styles['valueEmpty']] : [])].join(' ')}>{value ?? t('empty')}</div>
              )}

              <div className={styles['buttons']}>
                {editingThis && (
                  <Button variant="ghost" style={iconButtonStyle} title={thisTagNew ? t('Delete') : t('Reset')} aria-label={thisTagNew ? t('Delete') : t('Reset')} onClick={onResetClick}>
                    {thisTagNew ? <FiTrash2 aria-hidden /> : <FiRotateCcw aria-hidden />}
                  </Button>
                )}
                <Button variant={editingThis ? 'default' : 'ghost'} style={iconButtonStyle} disabled={editingTag != null && !editingThis} title={editingThis ? t('Done') : t('Edit')} aria-label={editingThis ? t('Done') : t('Edit')} onClick={() => onEditClick(tag)}>
                  {editingThis ? <FiCheck aria-hidden /> : <FiEdit2 aria-hidden />}
                </Button>
              </div>
            </motion.div>
          );
        })}
      </div>

      <form onSubmit={onAddSubmit} className={styles['add']}>
        <TextInput ref={editingTag == null ? ref : undefined} disabled={!canAdd} value={newTagKeyInput} onChange={(e) => setNewTagKeyInput(e.target.value)} placeholder={addTagTitle} aria-label={addTagTitle} />
        <Button type="submit" disabled={!canAdd}>{t('Add')}</Button>
      </form>

      {newTagKeyInputError && <div className={styles['problem']} role="alert">{t('Invalid character(s) found in key')}</div>}

      <div className={styles['clipboard']}>
        <CopyClipboardButton text={JSON.stringify(effectiveTags, null, 2)}>
          {({ onClick }) => <Button size="sm" onClick={onClick}>{t('Copy to clipboard')}</Button>}
        </CopyClipboardButton>

        <Button size="sm" onClick={onPasteClick}>{t('Paste')}</Button>
      </div>
    </>
  );
}

export default memo(TagEditor);
