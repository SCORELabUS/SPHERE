import { useContext } from 'react';
import { EditorValueContext } from '../contexts/editorValueContext';

export const useEditorValue = () => useContext(EditorValueContext);
