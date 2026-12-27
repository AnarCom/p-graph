import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CssBaseline, ThemeProvider } from '@mui/material';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { appTheme } from './theme';
import { App } from './App';
import { useEditorStore } from '../editor/store';
import { redo, undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import * as serialization from '../editor/serialization';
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
    expect(screen.queryByText('control')).not.toBeInTheDocument();
    expect(screen.queryByText('Готово')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Вернуться к графу' })).toHaveAttribute('href', '?');

  });

  it('serializes the latest graph only when opening JSON export', async () => {
    const serialize = vi.spyOn(serialization, 'toBackendJson');
    try {
      render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
      await screen.findByTestId('rf__node-python-read');
      act(() => useEditorStore.getState().updateNodeCode('python-read', 'print(42)'));
      expect(serialize).not.toHaveBeenCalled();
      fireEvent.click(screen.getByRole('button', { name: 'JSON' }));
      const preview = within(await screen.findByRole('dialog')).getByRole('textbox');
      expect((preview as HTMLTextAreaElement).value).toContain('print(42)');
      expect(serialize).toHaveBeenCalledTimes(1);
    } finally {
      serialize.mockRestore();
    }
  });

  it('shows graph control hints and updates the lock hint when toggled', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    const controls = within(await screen.findByTestId('rf__controls'));
    for (const name of ['Приблизить', 'Отдалить', 'Показать весь граф', 'Заблокировать кубики']) {
      const button = controls.getByRole('button', { name });
      fireEvent.mouseOver(button);
      expect(await screen.findByRole('tooltip')).toHaveTextContent(name);
      fireEvent.mouseLeave(button);
      await waitFor(() => expect(screen.queryByRole('tooltip')).not.toBeInTheDocument());
    }
    fireEvent.click(controls.getByRole('button', { name: 'Заблокировать кубики' }));
    const unlock = controls.getByRole('button', { name: 'Разблокировать кубики' });
    fireEvent.mouseOver(unlock);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Разблокировать кубики');
  });

  it('selects a node during a drag without waiting for a click', async () => {
    render(
      <ThemeProvider theme={appTheme}>
        <App />
      </ThemeProvider>,
    );
    const node = await screen.findByTestId('rf__node-input-file');
    const previous = screen.getByTestId('rf__node-return');
    fireEvent.click(previous);
    expect(previous).toHaveClass('selected');

    // d3-drag uses event.view, but jsdom rejects Vitest's window in MouseEventInit.
    const mouse = (type: string, clientX: number) => {
      const event = new MouseEvent(type, { bubbles: true, clientX, clientY: 165 });
      return Object.defineProperty(event, 'view', { value: window });
    };
    fireEvent(node, mouse('mousedown', 90));
    fireEvent(window, mouse('mousemove', 105));
    expect(node).toHaveClass('dragging', 'selected');
    expect(previous).not.toHaveClass('selected');
    fireEvent(window, mouse('mousemove', 130));
    fireEvent(window, mouse('mouseup', 130));
    expect(node).toHaveClass('selected');
    expect(node).not.toHaveClass('dragging');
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
        if (url.endsWith('/revisions/latest')) return new Response('{}', { status: 404 });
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
      await screen.findByText('Редактор графа');
      expect(fetchMock).toHaveBeenCalledWith(
        'http://apiserver.local/api/v1/pipelines/20000000-0000-4000-8000-000000000000/draft',
        expect.anything(),
      );
      const header = within(screen.getByRole('banner'));
      expect(header.getByText('Нет изменений')).toBeVisible();
      expect(header.getByRole('button', { name: 'Графы' })).toBeVisible();
      expect(header.queryByRole('link', { name: 'Черновик' })).not.toBeInTheDocument();
      expect(header.queryByRole('button', { name: /Импорт/ })).not.toBeInTheDocument();
      act(() =>
        useEditorStore.getState().updateNodeTitle('python-read', 'HTTP edit'),
      );
      expect(header.getByText('Есть изменения')).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
      expect(header.getByText('Сохранение…')).toBeVisible();
      await screen.findByText('Черновик сохранён на сервере');
      expect(header.getByText('Сохранено')).toBeVisible();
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

  it('opens graph issues after failed validation and keeps them separate from node settings', async () => {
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

    const panel = await screen.findByRole('complementary', { name: 'Проблемы графа' });
    const showIssues = { name: `Показать проблемы (${useEditorStore.getState().issues.length})` };
    expect(screen.queryByRole('button', showIssues)).not.toBeInTheDocument();
    expect(within(panel).queryByRole('tab')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Название кубика')).not.toBeInTheDocument();
    const notification = screen.getByText(/Найдено проблем/).closest('.MuiSnackbar-root');
    expect(notification).toHaveClass('MuiSnackbar-anchorOriginTopCenter');
    expect(screen.queryByRole('button', { name: 'Показать' })).not.toBeInTheDocument();

    const message = 'Вход «Файл» требует связей: 1';
    fireEvent.click(within(panel).getByText(message));
    expect(useEditorStore.getState().selectedNodeId).toBe('python-read');
    expect(panel).toBeVisible();

    fireEvent.click(screen.getByLabelText('Настройки кубика · Обработать файл'));
    const settings = screen.getByRole('complementary', { name: 'Настройки кубика' });
    expect(within(settings).getByLabelText('Название кубика')).toHaveValue('Обработать файл');
    expect(within(settings).queryByText(/Проблемы/)).not.toBeInTheDocument();
    expect(within(settings).queryByText(message)).not.toBeInTheDocument();
    expect(panel).not.toBeInTheDocument();
    expect(screen.getByRole('button', showIssues)).toBeVisible();

    fireEvent.click(screen.getByRole('button', showIssues));
    expect(settings).not.toBeInTheDocument();
    expect(screen.getByText(message)).toBeVisible();
    expect(screen.queryByRole('button', showIssues)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть правую панель' }));
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    expect(screen.getByRole('button', showIssues)).toBeVisible();

    act(() => useEditorStore.getState().setIssues([]));
    expect(screen.queryByRole('button', { name: /Показать проблемы/ })).not.toBeInTheDocument();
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
    expect(screen.getByLabelText('Название кубика')).toHaveValue('Загруженный файл');
    expect(screen.queryByLabelText('Имя входа')).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Настройки кубика · Обработать файл'));
    expect(screen.getByLabelText('Название кубика')).toHaveValue('Обработать файл');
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
    expect(screen.queryByRole('complementary', { name: 'Настройки кубика' })).not.toBeInTheDocument();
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
    expect(within(screen.getByRole('banner')).getByText('Сохранено')).toBeVisible();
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

  it('preserves Python selection and undo history across fullscreen changes', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    fireEvent.click(await screen.findByTestId('rf__node-python-read'));
    const field = await screen.findByRole('textbox', { name: 'Python-код' });
    const editor = EditorView.findFromDOM(field)!;
    const original = editor.state.doc.toString();
    act(() => editor.dispatch({ changes: { from: 0, insert: '#note' }, selection: { anchor: 5 } }));
    fireEvent.click(screen.getByRole('button', { name: 'Развернуть редактор' }));
    expect(within(await screen.findByRole('dialog')).getByRole('textbox')).toBe(field);
    expect(editor.state.selection.main.anchor).toBe(5);
    act(() => { undo(editor); });
    expect(editor.state.doc.toString()).toBe(original);
    fireEvent.click(screen.getByRole('button', { name: 'Готово' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('textbox', { name: 'Python-код' })).toBe(field);
    act(() => { redo(editor); });
    expect(editor.state.doc.toString()).toBe('#note' + original);
  });

  it('resizes the bottom panel and keeps the separate run log height', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    fireEvent.click(await screen.findByTestId('rf__node-python-read'));
    const handle = screen.getByRole('separator', { name: 'Высота панели кубика' });
    const initial = Number(handle.getAttribute('aria-valuenow'));
    fireEvent.pointerDown(handle, { clientY: 400 });
    fireEvent.pointerMove(window, { clientY: 320 });
    fireEvent.pointerUp(window);
    expect(handle).toHaveAttribute('aria-valuenow', String(initial + 80));
    fireEvent.click(screen.getByRole('button', { name: 'Логи запуска' }));
    const logHandle = screen.getByRole('separator', { name: 'Высота панели логов' });
    expect(logHandle).toHaveAttribute('aria-valuenow', '300');
    fireEvent.keyDown(logHandle, { key: 'End' });
    expect(logHandle).toHaveAttribute('aria-valuenow', logHandle.getAttribute('aria-valuemax'));
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть логи' }));
    expect(screen.getByRole('separator', { name: 'Высота панели кубика' }))
      .toHaveAttribute('aria-valuenow', String(initial + 80));
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('closes the node panel without deselecting the cube and reopens it on click', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    const node = await screen.findByTestId('rf__node-python-read');
    const close = { name: 'Закрыть панель кубика' };
    const expand = { name: 'Развернуть панель кубика' };
    fireEvent.click(node);
    fireEvent.click(screen.getByRole('button', expand));
    fireEvent.click(screen.getByRole('button', close));
    expect(screen.queryByRole('button', close)).not.toBeInTheDocument();
    expect(node).toHaveClass('selected');
    fireEvent.click(node);
    expect(screen.getByRole('button', expand)).toBeVisible();
    fireEvent.click(screen.getByTestId('rf__node-input-file'));
    fireEvent.click(screen.getByRole('button', close));
    expect(screen.queryByRole('button', close)).not.toBeInTheDocument();
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('expands console logs without layout controls and restores the panel height', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    fireEvent.click(await screen.findByTestId('rf__node-print-text'));
    const log = await screen.findByRole('log', { name: 'Логи кубика' });
    const height = { name: 'Высота панели кубика' };
    const handle = screen.getByRole('separator', height);
    const initial = handle.getAttribute('aria-valuenow');
    expect(screen.queryByRole('button', { name: 'В две колонки' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Развернуть панель кубика' }));
    expect(handle).not.toBeInTheDocument();
    expect(log).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить размер панели кубика' }));
    expect(screen.getByRole('separator', height)).toHaveAttribute('aria-valuenow', initial);
    expect(log).toBeVisible();
  });

  it('expands code and logs together without resetting the editor, split or panel height', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    fireEvent.click(await screen.findByTestId('rf__node-python-read'));
    const field = await screen.findByRole('textbox', { name: 'Python-код' });
    const log = await screen.findByRole('log', { name: 'Логи кубика' });
    const height = { name: 'Высота панели кубика' };
    const handle = screen.getByRole('separator', height);
    fireEvent.keyDown(handle, { key: 'ArrowUp' });
    const resized = handle.getAttribute('aria-valuenow');
    fireEvent.click(screen.getByRole('button', { name: 'Развернуть панель кубика' }));
    expect(handle).not.toBeInTheDocument();
    expect(field).toBeVisible();
    expect(log).toBeVisible();
    const split = screen.getByRole('separator', { name: 'Ширина колонки кода' });
    fireEvent.keyDown(split, { key: 'ArrowRight' });
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить размер панели кубика' }));
    expect(screen.getByRole('separator', height)).toHaveAttribute('aria-valuenow', resized);
    expect(split).toHaveAttribute('aria-valuenow', '52');
    expect(field).toBeVisible();
    expect(log).toBeVisible();
    expect(useEditorStore.getState().dirty).toBe(false);
  });

  it('defaults to two columns, keeps the cursor on layout changes and remembers the layout and split', async () => {
    render(<ThemeProvider theme={appTheme}><App /></ThemeProvider>);
    fireEvent.click(await screen.findByTestId('rf__node-python-read'));
    const field = await screen.findByRole('textbox', { name: 'Python-код' });
    const editor = EditorView.findFromDOM(field)!;
    act(() => editor.dispatch({ selection: { anchor: 5 } }));
    const split = { name: 'Ширина колонки кода' };
    expect(screen.getByRole('button', { name: 'В две колонки' })).toHaveAttribute('aria-pressed', 'true');
    const divider = screen.getByRole('separator', split);
    expect(divider).toHaveAttribute('aria-orientation', 'vertical');
    expect(divider).toHaveAttribute('aria-valuenow', '50');
    fireEvent.pointerDown(divider, { clientX: 100 });
    fireEvent.pointerMove(window, { clientX: 100 + window.innerWidth / 10 });
    fireEvent.pointerUp(window);
    expect(divider).toHaveAttribute('aria-valuenow', '60');
    fireEvent.keyDown(divider, { key: 'ArrowLeft' });
    expect(divider).toHaveAttribute('aria-valuenow', '58');
    fireEvent.click(screen.getByRole('button', { name: 'Друг под другом' }));
    expect(divider).not.toBeInTheDocument();
    expect(EditorView.findFromDOM(screen.getByRole('textbox', { name: 'Python-код' }))).toBe(editor);
    expect(editor.state.selection.main.anchor).toBe(5);
    act(() => useEditorStore.getState().selectNode(null));
    act(() => useEditorStore.getState().selectNode('python-read'));
    expect(screen.getByRole('button', { name: 'Друг под другом' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('separator', split)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'В две колонки' }));
    expect(screen.getByRole('separator', split)).toHaveAttribute('aria-valuenow', '58');
    expect(useEditorStore.getState().dirty).toBe(false);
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
