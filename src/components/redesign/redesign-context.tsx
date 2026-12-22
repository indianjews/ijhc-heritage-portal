'use client';

import { createContext, useContext } from 'react';

/**
 * Whether the current page is drawn in the redesign preview. Only
 * RedesignFrame (mounted for administrators in the preview) ever provides
 * `true`; everywhere else the default is `false`, so shared components such as
 * the primary navigation render exactly as they always have.
 */
const RedesignContext = createContext(false);
export const RedesignProvider = RedesignContext.Provider;
export const useRedesign = () => useContext(RedesignContext);
