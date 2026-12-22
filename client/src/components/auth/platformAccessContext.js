import { createContext, useContext } from 'react';

export const PlatformAccessContext = createContext({ state: 'unconfigured' });
export const usePlatformAccess = () => useContext(PlatformAccessContext);
