import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpPipelineRepository } from '../repository/HttpPipelineRepository';
import { ResourceBrowser } from './ResourceBrowser';

const json = (value: unknown) => new Response(JSON.stringify(value));
const repository = new HttpPipelineRepository({
  baseUrl: 'http://example.test/api/v1',
});
const folder = {
  folderId: 'data-folder',
  parentId: null,
  name: 'Данные',
  createdAt: '2026-12-04',
};
const artifact = {
  artifactId: 'file-one',
  folderId: folder.folderId,
  filename: 'данные.txt',
  size: 12,
  contentType: 'text/plain',
  createdAt: '2026-12-04',
};

describe('file and folder browser', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('navigates folders, creates a child folder and uploads a file into the selected folder', async () => {
    let uploaded = false,
      created = false;
    const fetchMock = vi.fn(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input));
        if (url.pathname.endsWith('/folders')) {
          if (init?.method === 'POST') {
            created = true;
            return json({
              ...folder,
              folderId: 'child',
              parentId: folder.folderId,
              name: 'Новая папка',
            });
          }
          if (!url.searchParams.has('parentId')) return json([folder]);
          return json(
            created
              ? [
                  {
                    ...folder,
                    folderId: 'child',
                    parentId: folder.folderId,
                    name: 'Новая папка',
                  },
                ]
              : [],
          );
        }
        if (url.pathname.endsWith('/artifacts')) {
          if (init?.method === 'POST') {
            uploaded = true;
            return json(artifact);
          }
          return json(uploaded ? [artifact] : []);
        }
        throw Error('Unexpected request');
      },
    );
    vi.stubGlobal('fetch', fetchMock);
    const onArtifact = vi.fn();
    render(
      <ResourceBrowser
        repository={repository}
        open
        onClose={() => {}}
        onArtifact={onArtifact}
      />,
    );
    fireEvent.click(
      await screen.findByRole('button', { name: '📁 Данные' }),
    );
    await screen.findByText('Папка пуста');
    expect(screen.queryByLabelText('Название папки')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Создать папку' }));
    fireEvent.change(await screen.findByLabelText('Название папки'), {
      target: { value: 'Новая папка' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    await screen.findByText('📁 Новая папка');
    const folderRequest = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).endsWith('/folders') && init?.method === 'POST',
    )!;
    expect(JSON.parse(String(folderRequest[1]!.body))).toEqual({
      name: 'Новая папка',
      parentId: 'data-folder',
    });
    const input = document.querySelector('input[type="file"]')!;
    fireEvent.change(input, {
      target: { files: [new File(['hello'], 'данные.txt')] },
    });
    await screen.findByText('данные.txt');
    const upload = fetchMock.mock.calls.find(
      ([url, init]) =>
        String(url).includes('/artifacts?') && init?.method === 'POST',
    )!;
    expect(String(upload[0])).toContain('folderId=data-folder');
    expect(upload[1]!.body).toBeInstanceOf(FormData);
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать' }));
    expect(onArtifact).toHaveBeenCalledWith(artifact);
  });

  it('shows a loading failure and can retry the same folder', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('API недоступен'));
    vi.stubGlobal('fetch', fetchMock);
    render(<ResourceBrowser repository={repository} open onClose={() => {}} />);
    await screen.findByText('API недоступен');
    fetchMock.mockImplementation(async () => json([]));
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() =>
      expect(screen.getByText('Папка пуста')).toBeInTheDocument(),
    );
  });
});
