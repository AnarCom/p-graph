import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CssBaseline, ThemeProvider } from '@mui/material';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { appTheme } from './theme';
import { App } from './App';
import { useEditorStore } from '../editor/store';
import { EditorView } from '@codemirror/view';
import { LocalPipelineRepository } from '../repository/LocalPipelineRepository';
import { sampleDraft } from '../mocks/sampleDraft';
import { backendDefinition } from '../runtime/contract';
import { mockNodeCatalog } from '../mocks/nodeCatalog';

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState({}, '', '/?mock=true');
  });

  it('loads the mock pipeline editor', async () => {
    render(
      <ThemeProvider theme={appTheme}>
        <CssBaseline />
        <App />
      </ThemeProvider>,
    );

    expect(await screen.findByText('Черновик')).toBeInTheDocument();
    expect(screen.getAllByText('Загруженный файл').length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    expect(screen.queryByRole('link', { name: 'Пример control' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Вернуться в pipeline' })).toHaveAttribute('href', '?');

  });

  it('keeps HTTP API as the default mode after integration with main', async () => {
    window.history.replaceState(
      {},
      '',
      '/?pipelineId=20000000-0000-4000-8000-000000000000',
    );
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (input) => {
        const url = String(input);
        if (url.endsWith('/content'))
          return new Response(sampleDraft.definition.nodes[1]!.implementation!.code);
        if (url.endsWith('/runs')) return new Response('[]');
        if (url.endsWith('/revisions')) return new Response('{"revisions":[]}');
        return new Response(
          JSON.stringify(
            url.includes('/node-catalog')
              ? mockNodeCatalog
              : {
                  baseRevision: null,
                  definition: backendDefinition(sampleDraft.definition),
                },
          ),
        );
      });
    try {
      render(
        <ThemeProvider theme={appTheme}>
          <App />
        </ThemeProvider>,
      );
      await screen.findByText('Редактор pipeline');
      expect(fetchMock).toHaveBeenCalledWith(
        'http://apiserver.local/api/v1/pipelines/20000000-0000-4000-8000-000000000000/draft',
        expect.anything(),
      );
      expect(
        screen.getByRole('link', { name: 'Черновик' }),
      ).toHaveAttribute('href', '?mock=true&returnPipelineId=20000000-0000-4000-8000-000000000000');
      act(() =>
        useEditorStore.getState().updateNodeTitle('python-read', 'HTTP edit'),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
      await screen.findByText('Черновик сохранён на сервере');
      expect(fetchMock).toHaveBeenCalledWith(
        'http://apiserver.local/api/v1/pipelines/20000000-0000-4000-8000-000000000000/draft',
        expect.objectContaining({ method: 'PUT' }),
      );
      expect(
        localStorage.getItem('p-graph:mock-draft:pipeline-print-file:v1'),
      ).toBeNull();
    } finally {
      fetchMock.mockRestore();
      window.history.replaceState({}, '', '/?mock=true');
    }
  });

  it('opens and saves the control example separately from the main draft', async () => {
    const key = 'p-graph:mock-draft:pipeline-print-file:v1';
    const original = JSON.stringify(sampleDraft);
    localStorage.setItem(key, original);
    window.history.replaceState({}, '', '/?example=control');
    try {
      render(
        <ThemeProvider theme={appTheme}>
          <App />
        </ThemeProvider>,
      );
      await screen.findByText('Пример: сигнал control');
      expect(
        useEditorStore
          .getState()
          .definition?.nodes.some((node) => node.id === 'control-after'),
      ).toBe(true);
      fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
      await screen.findByText('Граф готов к запуску');
      act(() =>
        useEditorStore
          .getState()
          .updateNodeTitle('control-prepare', 'Мой пример'),
      );
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
      await screen.findByText('Черновик сохранён в localStorage');
      expect(localStorage.getItem(key)).toBe(original);
      const restored = await new LocalPipelineRepository().getDraft(
        'pipeline-control-example',
      );
      expect(
        restored.definition.nodes.find((node) => node.id === 'control-prepare')
          ?.title,
      ).toBe('Мой пример');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('opens the issues panel after failed validation', async () => {
    render(
      <ThemeProvider theme={appTheme}>
        <CssBaseline />
        <App />
      </ThemeProvider>,
    );

    await screen.findByText('Черновик');
    act(() => {
      useEditorStore.getState().removeEdge('edge-input-read');
    });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));

    await waitFor(() => {
      expect(screen.getByRole('tab', { name: /Проблемы/ })).toHaveAttribute(
        'aria-selected',
        'true',
      );
    });
    expect(
      screen.getByRole('button', { name: 'Показать' }),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText('Вход «Файл» требует связей: 1'));
    expect(useEditorStore.getState().selectedNodeId).toBe('python-read');
  });

  it('keeps the restored draft clean after reset', async () => {
    render(
      <ThemeProvider theme={appTheme}>
        <CssBaseline />
        <App />
      </ThemeProvider>,
    );

    await screen.findByText('Черновик');
    act(() => {
      useEditorStore.getState().removeEdge('edge-input-read');
    });
    expect(useEditorStore.getState().dirty).toBe(true);

    fireEvent.click(
      screen.getByRole('button', {
        name: 'Вернуть исходный демонстрационный граф',
      }),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Сбросить' }));

    await waitFor(() => {
      expect(useEditorStore.getState().dirty).toBe(false);
    });
    expect(screen.getByText('Демо-граф восстановлен')).toBeInTheDocument();
  });

  it('edits Python code and ports and saves both in the local draft', async () => {
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('Черновик');
    act(() => useEditorStore.getState().selectNode('python-read'));
    expect(await screen.findByRole('textbox', { name: 'Python-код' })).toBeVisible();
    expect(screen.queryByRole('combobox', { name: 'Версия Python' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Настройки кубика' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Настройки кубика · Загруженный файл'));
    expect(screen.getByLabelText('Название блока')).toHaveValue('Загруженный файл');
    fireEvent.click(screen.getByLabelText('Настройки кубика · Обработать файл'));
    expect(screen.getByLabelText('Название блока')).toHaveValue('Обработать файл');
    fireEvent.mouseDown(
      screen.getByRole('combobox', { name: 'Версия Python' }),
    );
    fireEvent.click(screen.getByRole('option', { name: '3.13' }));
    fireEvent.change(screen.getByLabelText('Зависимости Python'), {
      target: { value: 'requests==2.32.5\n\nnumpy==2.2.0\n' },
    });
    expect(screen.getByLabelText('Зависимости Python')).toHaveValue(
      'requests==2.32.5\n\nnumpy==2.2.0\n',
    );
    expect(screen.queryByRole('tab', { name: 'Кубик' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть правую панель' }));
    expect(screen.queryByRole('tab', { name: 'Настройки' })).not.toBeInTheDocument();
    expect(await screen.findByRole('textbox', { name: 'Python-код' })).toBeVisible();
    act(() => useEditorStore.getState().selectEdge('edge-read-print'));
    fireEvent.change(screen.getByLabelText('Имя связи'), {
      target: { value: 'content' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Применить' }));
    expect(
      useEditorStore
        .getState()
        .definition?.edges.find((edge) => edge.id === 'edge-read-print')?.source
        .port,
    ).toBe('content');

    act(() => useEditorStore.getState().selectNode('python-read'));
    const content = await screen.findByRole('textbox', { name: 'Python-код' });
    const editor = EditorView.findFromDOM(content)!;
    const code = 'from pathlib import Path\n\nPath("/outputs/content").write_text("updated")\n';
    act(() =>
      editor.dispatch({
        changes: { from: 0, to: editor.state.doc.length, insert: code },
      }),
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить' }));
    await screen.findByText('Черновик сохранён в localStorage');
    const draft = await new LocalPipelineRepository().getDraft(
      'pipeline-print-file',
    );
    const restored = draft.definition.nodes.find(
      (node) => node.id === 'python-read',
    )!;
    expect(restored.implementation?.code).toBe(code);
    expect(restored.implementation?.pythonVersion).toBe('3.13');
    expect(restored.implementation?.requirements).toEqual([
      'requests==2.32.5',
      'numpy==2.2.0',
    ]);
    expect(restored.outputs?.[0]?.name).toBe('content');
  });

  it('shows the selected cube logs below its code and hides empty logs', async () => {
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    await screen.findByText('Черновик');
    act(() => useEditorStore.getState().selectNode('python-read'));
    expect(
      await screen.findByText(/Прочитано символов: 18/),
    ).toBeInTheDocument();
    act(() => {
      const type = useEditorStore
        .getState()
        .catalog!.nodeTypes.find((type) => type.type === 'builtin.python')!;
      useEditorStore.getState().addNode(type);
    });
    await waitFor(() => {
      expect(screen.queryByRole('log', { name: 'Логи кубика' })).not.toBeInTheDocument();
    });
    expect(screen.queryByText(/Логов пока нет/)).not.toBeInTheDocument();
  });
});
