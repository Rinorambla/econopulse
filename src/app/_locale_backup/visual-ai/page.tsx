'use client';

import RequirePlan from '@/components/RequirePlan';
import WorldMonitor from '@/components/visual/WorldMonitor';

export default function VisualAIPage() {
  return (
    <RequirePlan min="premium">
      <WorldMonitor />
    </RequirePlan>
  );
}
