'use client';

import RequirePlan from '@/components/RequirePlan';
import DashboardTerminal from '@/components/dashboard/DashboardTerminal';

export default function DashboardPage() {
  return (
    <RequirePlan min="premium">
      <DashboardTerminal />
    </RequirePlan>
  );
}
