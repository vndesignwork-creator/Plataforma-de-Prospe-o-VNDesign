import type { Metadata } from 'next';
import { InternalProjectDetail } from '@/components/projects/internal-project-detail';

export const metadata: Metadata = { title: 'O meu projeto' };

export default async function InternalProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <InternalProjectDetail id={id} />;
}
