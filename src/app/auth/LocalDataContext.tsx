import { createContext, useContext, type ReactNode } from 'react';
import { inertLocalData, type LocalDataService } from '../../services/localData';

/** Without a provider nothing is stored, so there is nothing to purge, keep or warn about. */
const LocalDataContext = createContext<LocalDataService>(inertLocalData);

/** Gives the logout controls and the Account page the page's local data service. */
export function LocalDataProvider({
  localData,
  children,
}: {
  localData?: LocalDataService;
  children: ReactNode;
}) {
  const inherited = useContext(LocalDataContext);
  return <LocalDataContext value={localData ?? inherited}>{children}</LocalDataContext>;
}

export function useLocalData(): LocalDataService {
  return useContext(LocalDataContext);
}
