(() => {
  const create = ({ api }) => {
    const byId = id => document.getElementById(id);
    const notesList = byId("personal-notes-list");
    const notesCount = byId("personal-notes-count");
    const notesMore = byId("personal-notes-more");
    const noteForm = byId("personal-note-form");
    const noteTitle = byId("personal-note-title");
    const noteBody = byId("personal-note-body");
    const noteDate = byId("personal-note-date");
    const noteSave = byId("personal-note-save");
    const noteCancel = byId("personal-note-cancel");
    const noteStatus = byId("personal-note-status");
    const tasksList = byId("personal-tasks-list");
    const tasksCount = byId("personal-tasks-count");
    const tasksMore = byId("personal-tasks-more");
    const taskForm = byId("personal-task-form");
    const taskTitle = byId("personal-task-title");
    const taskDescription = byId("personal-task-description");
    const taskDueOn = byId("personal-task-due-on");
    const taskPriority = byId("personal-task-priority");
    const taskTags = byId("personal-task-tags");
    const taskChecklist = byId("personal-task-checklist");
    const taskDependencies = byId("personal-task-dependencies");
    const taskCompleted = byId("personal-task-completed");
    const taskSave = byId("personal-task-save");
    const taskCancel = byId("personal-task-cancel");
    const taskStatus = byId("personal-task-status");
    const state = {
      notes: [],
      tasks: [],
      notesCursor: null,
      tasksCursor: null,
      editingNote: null,
      editingTask: null,
      loadingNotes: false,
      loadingTasks: false,
      notesRefreshPending: false,
      tasksRefreshPending: false
    };

    const message = (container, className, text) => {
      const element = document.createElement("p");
      element.className = className;
      element.textContent = text;
      container.replaceChildren(element);
    };

    const resetNoteForm = () => {
      noteForm.reset();
      state.editingNote = null;
      noteSave.textContent = "Сохранить заметку";
      noteCancel.hidden = true;
      noteStatus.textContent = "";
    };

    const resetTaskForm = () => {
      taskForm.reset();
      state.editingTask = null;
      taskSave.textContent = "Добавить задачу";
      taskCancel.hidden = true;
      taskStatus.textContent = "";
      refreshDependencyOptions();
    };

    const refreshDependencyOptions = () => {
      const selected = new Set(
        Array.from(taskDependencies.selectedOptions, option => option.value)
      );
      taskDependencies.replaceChildren();
      state.tasks.forEach(task => {
        if (task.id === state.editingTask?.id) return;
        const option = document.createElement("option");
        option.value = task.id;
        option.textContent = task.title;
        option.selected = selected.has(task.id) ||
          state.editingTask?.depends_on_ids?.includes(task.id) === true;
        taskDependencies.append(option);
      });
      (state.editingTask?.depends_on_ids || []).forEach(id => {
        if (state.tasks.some(task => task.id === id)) return;
        const option = document.createElement("option");
        option.value = id;
        option.textContent = "Задача " + id.slice(0, 8);
        option.selected = true;
        taskDependencies.append(option);
      });
    };

    const renderNotes = () => {
      notesCount.textContent = String(state.notes.length);
      notesList.replaceChildren();
      if (!state.notes.length) {
        message(notesList, "notes-empty", "Личных заметок пока нет. Создайте первую запись.");
        return;
      }
      state.notes.forEach(note => {
        const card = document.createElement("article");
        card.className = "note-card personal-note-card";
        const heading = document.createElement("div");
        heading.className = "personal-record-heading";
        const title = document.createElement("strong");
        title.textContent = note.title;
        const date = document.createElement("time");
        date.textContent = note.note_date || "Без даты";
        if (note.note_date) date.dateTime = note.note_date;
        heading.append(title, date);
        card.append(heading);
        if (note.body) {
          const body = document.createElement("p");
          body.className = "note-text";
          body.textContent = note.body;
          card.append(body);
        }
        const actions = document.createElement("div");
        actions.className = "note-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "text-button";
        edit.textContent = "Изменить";
        edit.addEventListener("click", () => {
          state.editingNote = note;
          noteTitle.value = note.title;
          noteBody.value = note.body;
          noteDate.value = note.note_date || "";
          noteSave.textContent = "Сохранить изменения";
          noteCancel.hidden = false;
          noteStatus.textContent = "Редактирование заметки";
          noteTitle.focus();
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "text-button note-delete";
        remove.textContent = "Удалить";
        remove.addEventListener("click", async () => {
          if (!window.confirm("Удалить заметку «" + note.title + "»?")) return;
          remove.disabled = true;
          try {
            await api("/personal-notes/" + encodeURIComponent(note.id), { method: "DELETE" });
            if (state.editingNote?.id === note.id) resetNoteForm();
            await loadNotes();
          } catch (error) {
            noteStatus.textContent = error.message;
            remove.disabled = false;
          }
        });
        actions.append(edit, remove);
        card.append(actions);
        notesList.append(card);
      });
    };

    const loadNotes = async (append = false) => {
      if (state.loadingNotes) {
        if (!append) state.notesRefreshPending = true;
        return;
      }
      if (append && !state.notesCursor) return;
      state.loadingNotes = true;
      notesMore.disabled = true;
      if (!append) state.notesCursor = null;
      const query = new URLSearchParams({ limit: "20" });
      if (append) query.set("cursor", state.notesCursor);
      try {
        const page = await api("/personal-notes?" + query.toString());
        state.notes = append ? state.notes.concat(page.items) : page.items;
        state.notesCursor = page.next_cursor;
        notesMore.hidden = !state.notesCursor;
        renderNotes();
      } catch (error) {
        if (!append) message(notesList, "notes-empty", error.message);
        noteStatus.textContent = error.message;
      } finally {
        state.loadingNotes = false;
        notesMore.disabled = false;
        if (state.notesRefreshPending) {
          state.notesRefreshPending = false;
          void loadNotes();
        }
      }
    };

    noteForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!noteTitle.value.trim()) return;
      const note = state.editingNote;
      const payload = {
        title: noteTitle.value,
        body: noteBody.value,
        note_date: noteDate.value || null
      };
      if (note) payload.expected_version = note.version;
      noteSave.disabled = true;
      noteStatus.textContent = note ? "Сохраняем изменения…" : "Создаём заметку…";
      try {
        await api(
          note ? "/personal-notes/" + encodeURIComponent(note.id) : "/personal-notes",
          { method: note ? "PATCH" : "POST", body: JSON.stringify(payload) }
        );
        resetNoteForm();
        noteStatus.textContent = "Заметка сохранена.";
        await loadNotes();
      } catch (error) {
        noteStatus.textContent = error.message;
      } finally {
        noteSave.disabled = false;
      }
    });
    noteCancel.addEventListener("click", resetNoteForm);
    notesMore.addEventListener("click", () => loadNotes(true));

    const taskPayload = (task, overrides = {}) => ({
      title: overrides.title ?? task.title,
      description: overrides.description ?? task.description ?? "",
      due_on: overrides.due_on ?? task.due_on ?? null,
      completed: overrides.completed ?? Boolean(task.completed),
      priority: overrides.priority ?? task.priority ?? "normal",
      tags: overrides.tags ?? task.tags ?? [],
      checklist: overrides.checklist ?? (task.checklist || []).map(item => ({
        title: item.title,
        completed: Boolean(item.completed)
      })),
      depends_on_ids: overrides.depends_on_ids ?? task.depends_on_ids ?? [],
      expected_version: task.version
    });

    const updateTask = async (task, overrides = {}) => {
      await api("/personal-tasks/" + encodeURIComponent(task.id), {
        method: "PATCH",
        body: JSON.stringify(taskPayload(task, overrides))
      });
      await loadTasks();
    };

    const renderTasks = () => {
      tasksCount.textContent = String(state.tasks.length);
      tasksList.replaceChildren();
      if (!state.tasks.length) {
        message(tasksList, "tasks-empty", "Личных задач пока нет. Добавьте первую.");
        refreshDependencyOptions();
        return;
      }
      state.tasks.forEach(task => {
        const card = document.createElement("article");
        card.className = "task-card personal-task-card" + (task.completed ? " completed" : "");
        const check = document.createElement("input");
        check.type = "checkbox";
        check.className = "task-check";
        check.checked = Boolean(task.completed);
        check.setAttribute("aria-label", (task.completed ? "Вернуть задачу в работу: " : "Завершить: ") + task.title);
        check.addEventListener("change", async () => {
          check.disabled = true;
          try {
            await updateTask(task, { completed: check.checked });
          } catch (error) {
            taskStatus.textContent = error.message;
            check.checked = Boolean(task.completed);
            check.disabled = false;
          }
        });
        const main = document.createElement("div");
        main.className = "task-main";
        const title = document.createElement("strong");
        title.className = "task-title";
        title.textContent = task.title;
        main.append(title);
        if (task.description) {
          const description = document.createElement("p");
          description.className = "task-description";
          description.textContent = task.description;
          main.append(description);
        }
        const meta = document.createElement("div");
        meta.className = "task-meta";
        const due = document.createElement("span");
        due.textContent = task.due_on || "Без срока";
        const priority = document.createElement("span");
        const priorityLabels = {
          urgent: "Срочный",
          high: "Высокий",
          normal: "Обычный",
          low: "Низкий"
        };
        priority.textContent = "Приоритет: " + (priorityLabels[task.priority] || "Обычный");
        meta.append(due, priority);
        main.append(meta);
        if (task.tags?.length) {
          const tags = document.createElement("p");
          tags.className = "personal-task-tags";
          tags.textContent = task.tags.map(tag => "#" + tag).join(" ");
          main.append(tags);
        }
        if (task.checklist?.length) {
          const checklist = document.createElement("ul");
          checklist.className = "personal-task-checklist-list";
          task.checklist.forEach((item, index) => {
            const row = document.createElement("li");
            const itemCheck = document.createElement("input");
            itemCheck.type = "checkbox";
            itemCheck.checked = Boolean(item.completed);
            itemCheck.setAttribute("aria-label", "Пункт " + (index + 1) + ": " + item.title);
            const itemTitle = document.createElement("span");
            itemTitle.textContent = item.title;
            if (item.completed) itemTitle.className = "completed";
            itemCheck.addEventListener("change", async () => {
              itemCheck.disabled = true;
              const nextChecklist = task.checklist.map(entry => ({
                title: entry.title,
                completed: entry.id === item.id ? itemCheck.checked : Boolean(entry.completed)
              }));
              try {
                await updateTask(task, { checklist: nextChecklist });
              } catch (error) {
                taskStatus.textContent = error.message;
                itemCheck.checked = Boolean(item.completed);
                itemCheck.disabled = false;
              }
            });
            row.append(itemCheck, itemTitle);
            checklist.append(row);
          });
          main.append(checklist);
        }
        if (task.depends_on_ids?.length) {
          const dependencies = document.createElement("p");
          dependencies.className = "personal-task-dependencies";
          dependencies.textContent = "Зависимостей: " + task.depends_on_ids.length;
          main.append(dependencies);
        }
        const actions = document.createElement("div");
        actions.className = "task-actions";
        const edit = document.createElement("button");
        edit.type = "button";
        edit.textContent = "Изменить";
        edit.addEventListener("click", () => {
          taskDependencies.replaceChildren();
          state.editingTask = task;
          taskTitle.value = task.title;
          taskDescription.value = task.description || "";
          taskDueOn.value = task.due_on || "";
          taskPriority.value = task.priority || "normal";
          taskTags.value = (task.tags || []).join(", ");
          taskChecklist.value = (task.checklist || []).map(item => item.title).join("\n");
          taskCompleted.checked = Boolean(task.completed);
          refreshDependencyOptions();
          taskSave.textContent = "Сохранить изменения";
          taskCancel.hidden = false;
          taskStatus.textContent = "Редактирование задачи";
          taskTitle.focus();
        });
        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "task-delete";
        remove.textContent = "Удалить";
        remove.addEventListener("click", async () => {
          if (!window.confirm("Удалить задачу «" + task.title + "»?")) return;
          remove.disabled = true;
          try {
            await api("/personal-tasks/" + encodeURIComponent(task.id), { method: "DELETE" });
            if (state.editingTask?.id === task.id) resetTaskForm();
            await loadTasks();
          } catch (error) {
            taskStatus.textContent = error.message;
            remove.disabled = false;
          }
        });
        actions.append(edit, remove);
        card.append(check, main, actions);
        tasksList.append(card);
      });
      refreshDependencyOptions();
    };

    const loadTasks = async (append = false) => {
      if (state.loadingTasks) {
        if (!append) state.tasksRefreshPending = true;
        return;
      }
      if (append && !state.tasksCursor) return;
      state.loadingTasks = true;
      tasksMore.disabled = true;
      if (!append) state.tasksCursor = null;
      const query = new URLSearchParams({ limit: "20" });
      if (append) query.set("cursor", state.tasksCursor);
      try {
        const page = await api("/personal-tasks?" + query.toString());
        state.tasks = append ? state.tasks.concat(page.items) : page.items;
        state.tasksCursor = page.next_cursor;
        tasksMore.hidden = !state.tasksCursor;
        renderTasks();
      } catch (error) {
        if (!append) message(tasksList, "tasks-empty", error.message);
        taskStatus.textContent = error.message;
      } finally {
        state.loadingTasks = false;
        tasksMore.disabled = false;
        if (state.tasksRefreshPending) {
          state.tasksRefreshPending = false;
          void loadTasks();
        }
      }
    };

    taskForm.addEventListener("submit", async event => {
      event.preventDefault();
      if (!taskTitle.value.trim()) return;
      const task = state.editingTask;
      const oldChecklist = new Map();
      (task?.checklist || []).forEach(item => {
        const states = oldChecklist.get(item.title) || [];
        states.push(Boolean(item.completed));
        oldChecklist.set(item.title, states);
      });
      const checklist = taskChecklist.value.split(/\r?\n/)
        .map(title => title.trim())
        .filter(Boolean)
        .map(title => ({
          title,
          completed: oldChecklist.get(title)?.shift() ?? false
        }));
      const payload = {
        title: taskTitle.value,
        description: taskDescription.value,
        due_on: taskDueOn.value || null,
        completed: taskCompleted.checked,
        priority: taskPriority.value,
        tags: taskTags.value.split(",").map(tag => tag.trim()).filter(Boolean),
        checklist,
        depends_on_ids: Array.from(taskDependencies.selectedOptions, option => option.value)
      };
      if (task) payload.expected_version = task.version;
      taskSave.disabled = true;
      taskStatus.textContent = task ? "Сохраняем изменения…" : "Создаём задачу…";
      try {
        await api(
          task ? "/personal-tasks/" + encodeURIComponent(task.id) : "/personal-tasks",
          { method: task ? "PATCH" : "POST", body: JSON.stringify(payload) }
        );
        resetTaskForm();
        taskStatus.textContent = "Задача сохранена.";
        await loadTasks();
      } catch (error) {
        taskStatus.textContent = error.message;
      } finally {
        taskSave.disabled = false;
      }
    });
    taskCancel.addEventListener("click", resetTaskForm);
    tasksMore.addEventListener("click", () => loadTasks(true));

    const loadAll = async () => {
      await Promise.all([loadNotes(), loadTasks()]);
    };
    return { loadAll, loadNotes, loadTasks };
  };

  window.GatherlyPersonalToolsUI = { create };
})();
