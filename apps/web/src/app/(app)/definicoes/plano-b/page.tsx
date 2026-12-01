import type { Metadata } from 'next';
import { PlanBView } from '@/components/settings/plan-b-view';

export const metadata: Metadata = { title: 'Definições · Plano B' };

/** O essencial para alguém assumir o negócio, se ficares impedido de trabalhar. */
export default function Page() {
  return <PlanBView />;
}
