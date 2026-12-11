import { createContext } from 'react';
import type { TabParamList } from './types';

// El layout de escritorio cambia de pestaña con estado local, no con un navigator: las pantallas lo usan desde aquí.
export const DesktopTabContext = createContext<((route: keyof TabParamList) => void) | null>(null);
