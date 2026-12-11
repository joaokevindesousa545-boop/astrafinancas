import { createContext, useContext } from 'react';

export type FinanceUsage = {
  canAdd: boolean;
  lifetime: boolean;
  daysRemaining: number;
  requestPurchase: () => void;
};

export const FinanceUsageContext = createContext<FinanceUsage | null>(null);

export function useFinanceUsage() {
  const usage = useContext(FinanceUsageContext);
  if (!usage) throw new Error('Acesso financeiro não verificado.');
  return usage;
}