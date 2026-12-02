import { createContext } from 'react';
import type { TypeStyle } from './palette';

export const TypeStylesContext = createContext<ReadonlyMap<string, TypeStyle>>(new Map());
