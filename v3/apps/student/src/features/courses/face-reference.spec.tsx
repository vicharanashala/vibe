import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';

import { api, ok, resetSession } from '@/test/session';

import { useUpdateFaceReference } from './queries';

vi.mock('@/lib/firebase', () => import('@/test/session').then((m) => m.firebaseModule));
vi.mock('firebase/auth', async (orig) => ({ ...(await orig<object>()), ...(await import('@/test/session')).firebaseAuthFns }));
vi.mock('@/lib/api', () => import('@/test/session').then((m) => m.apiModule));

const refused = (status: number) => ({ error: { message: 'No' }, response: new Response(null, { status }) });

async function save() {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useUpdateFaceReference('course', 'version'), { wrapper });
  act(() => result.current.mutate({ profileImage: 'data:image/jpeg;base64,photo', faceEmbedding: [] }));
  await waitFor(() => expect(result.current.isPending || result.current.isIdle).toBe(false));
  return result.current.status;
}

describe('saving a reference photo', () => {
  beforeEach(resetSession);

  it('is done once saved, or when one is already on file', async () => {
    api.PATCH.mockResolvedValue(ok({}));
    expect(await save()).toBe('success');
    api.PATCH.mockResolvedValue(refused(409));
    expect(await save()).toBe('success');
  });

  it('reports any other problem', async () => {
    api.PATCH.mockResolvedValue(refused(500));
    expect(await save()).toBe('error');
  });
});
