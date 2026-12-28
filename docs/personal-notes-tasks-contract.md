# MAVIKA — контракт автономных заметок и задач

**Статус:** контракт реализован частично в серверной ветке: PersonalNote и PersonalTask получили отдельные таблицы, repositories, application services, owner-scoped API, экспорт и erasure coverage. Relations, frontend integration и offline sync остаются отдельными этапами.  
**Ветка:** `refactor/notes-tasks-application-services`  
**Основание:** `docs/prototype-notes-tasks-mapping.md`, HTML-прототип Modular vNext и аудит текущих repositories, privacy/export/erasure и offline-sync.

## 1. Границы контекста

Ввести самостоятельный личный контекст, не переиспользуя event-scoped сущности:

- `PersonalNote` и `PersonalTask` — личные объекты пользователя.
- `EventNote` и `EventTask` остаются привязанными к встречам и сохраняют существующие ACL, API, offline-команды и транзакционные гарантии.
- Никакого nullable `event_id` в существующих таблицах.
- Проекты, материалы и связи с ними не включаются в первую серверную итерацию: сначала для них нужен отдельный доменный контракт и ACL.

Первая серверная версия автономных заметок и задач — private-by-default и owner-only. Совместное редактирование, публичные ссылки и передача владения не входят в этот контракт. Это безопасный базовый режим для privacy-first приложения; расширять доступ можно только отдельным решением с тестами ACL.

## 2. PersonalNote

### Поля

| Поле | Тип/ограничение | Правило |
|---|---|---|
| `id` | UUID, primary key | Генерируется сервером |
| `owner_id` | FK → `users.id`, NOT NULL | Берётся из аутентифицированной сессии, не из тела запроса |
| `title` | TEXT, 1–100 символов после trim | Обязателен |
| `body` | TEXT, 0–20 000 символов после нормализации | Пустое тело допустимо, если заголовок заполнен |
| `note_date` | nullable date-only | Строгий календарный `YYYY-MM-DD`, без времени и timezone |
| `version` | integer, NOT NULL, default 1 | Монотонно увеличивается при каждом изменении |
| `created_at`, `updated_at` | UTC ISO-8601 | Выставляются сервером |

Удаление пользователя каскадно удаляет его личные заметки. Владелец неизменяем после создания; transfer ownership не поддерживается.

## 3. PersonalTask

### Поля

| Поле | Тип/ограничение | Правило |
|---|---|---|
| `id` | UUID, primary key | Генерируется сервером |
| `owner_id` | FK → `users.id`, NOT NULL | Только из сессии |
| `title` | TEXT, 1–100 символов после trim | Обязателен |
| `description` | TEXT, 0–20 000 символов | Пустое значение допустимо |
| `due_on` | nullable date-only | Строгий `YYYY-MM-DD`; не datetime |
| `completed` | boolean | По умолчанию false |
| `priority` | enum `urgent`, `high`, `normal`, `low` | По умолчанию `normal` |
| `version` | integer, NOT NULL, default 1 | Увеличивается при изменении задачи или её дочерних структур |
| `created_at`, `updated_at` | UTC ISO-8601 | Выставляются сервером |

`due_on` не переиспользует `EventTask.due_at`: дата задачи в личном контексте — календарная дата без времени и timezone. При будущей поддержке напоминаний локальное время и timezone должны быть отдельными полями/настройками, а не неявно выводиться из date-only.

### Нормализованные дочерние структуры

Не хранить произвольные JSON-массивы `tags`, `subtasks` и `blockedBy` в колонках задачи.

- **Tags:** `personal_tags(id, owner_id, name, normalized_name)` и `personal_task_tags(task_id, tag_id)`. Уникальность тега в пределах владельца по нормализованному имени; ограничение до 10 тегов на задачу проверяется в application/domain layer внутри транзакции.
- **Checklist items:** `personal_task_items(id, task_id, title, position, completed, created_at, updated_at)`. До 50 пунктов на задачу; порядок задаётся целым `position`; удаление задачи каскадно удаляет пункты.
- **Dependencies:** `personal_task_dependencies(task_id, depends_on_task_id)`. Связь направленная: задача A зависит от задачи B. Запретить self-dependency, дубликаты и циклы. Обе задачи обязаны принадлежать одному owner. Проверка графа и запись выполняются под одной write-транзакцией. Завершение задачи, у которой есть незавершённые зависимости, отклоняется доменным конфликтом; UI может показывать причину блокировки.

Удаление tag удаляет только связи с задачами; задача и остальные tags сохраняются. Удаление checklist item не влияет на задачу. Удаление задачи каскадно удаляет её tags links, checklist items и входящие/исходящие dependency edges.

## 4. ACL и транзакционные гарантии

- Все операции требуют действующую аутентифицированную сессию.
- `owner_id` никогда не принимается от клиента как авторитетный параметр; он выводится из пользователя сессии.
- Чтение, изменение, завершение и удаление ограничиваются `id + owner_id` в SQL.
- Для отсутствующего и чужого объекта API возвращает одинаковый 404, не раскрывая существование записи.
- Список объектов фильтруется по owner и использует стабильную сортировку с уникальным tie-breaker.
- Создание, обновление, удаление и изменение дочерних структур выполняются в одной транзакции. Проверка владельца, лимитов, связей/зависимостей и фактическая запись не должны разделяться на независимые транзакции.
- При изменении задачи через tags/items/dependencies увеличиваются её `version` и `updated_at` в той же транзакции.
- Использовать существующий transaction boundary и SQLite connection; не создавать отдельную БД и не вкладывать транзакции.

## 5. Связи объектов — поэтапный запуск

Прототип использует двусторонние `links` между разными типами объектов. Не переносить массивы идентификаторов напрямую.

**Первая серверная версия:** разрешить только связи между личными объектами одного владельца: note↔note, note↔task и task↔task. Все endpoints обязаны принадлежать тому же owner. Симметричные связи хранятся канонически (меньший ID первым), с UNIQUE pair и CHECK против self-link. Task dependency остаётся отдельной направленной сущностью и не подменяется обычной ссылкой.

Для ссылок с полиморфными endpoints нельзя полагаться на обычный SQLite FK. Если будет выбрана одна polymorphic relation table, обязательны транзакционная проверка обоих endpoints, атомарное удаление dangling relations, запрет дубликатов/self-link и consistency audit. Альтернатива — типизированные relation tables с реальными FK и ON DELETE CASCADE; предпочтительнее, если набор типов фиксирован.

**Пока запрещены:** personal↔event связи, ссылки на проекты и материалы, а также совместные ссылки между разными владельцами. Причина — у event objects другой ACL и event-level revision/offline semantics. Разрешить эти связи можно только после отдельной матрицы прав и определения того, какая сторона имеет право раскрывать существование и метаданные другой.

## 6. API-контракт (текущая реализация)

- `GET /personal-notes`, `POST /personal-notes`
- `GET /personal-notes/{note_id}`, `PATCH /personal-notes/{note_id}`, `DELETE /personal-notes/{note_id}`
- `GET /personal-tasks`, `POST /personal-tasks`
- `GET /personal-tasks/{task_id}`, `PATCH /personal-tasks/{task_id}`, `DELETE /personal-tasks/{task_id}`
- Дочерние операции tasks (tags, checklist items, dependencies) должны иметь явные endpoints/use cases либо входить в один атомарный task update; не разрешать произвольное массовое изменение JSON.
- Клиент не может назначать `owner_id`, `created_at`, `updated_at` или `version`.
- PATCH принимает `expected_version`. Несовпадение возвращает 409 с безопасной информацией о текущей версии; сервер не делает молчаливый last-write-wins.
- `GET /personal-notes` и `GET /personal-tasks` возвращают объект `{items, next_cursor, limit}`; `limit` по умолчанию 50, допустимый диапазон 1–100.
- Обе коллекции используют keyset pagination: сортировка `updated_at DESC, id DESC`; непрозрачный Base64URL cursor содержит оба значения последней записи страницы. `next_cursor` равен null, когда следующей страницы нет.
- PATCH требует полный нормализованный snapshot объекта и `expected_version`; несовпадение версии возвращает 409. Отсутствующий или чужой объект возвращает 404.
- Для завершения задачи с незавершёнными зависимостями возвращается 409 с `dependency_ids`.

Schemas, response shapes, error codes и лимиты зафиксированы в FastAPI routes и integration tests.

## 7. Удаление аккаунта, экспорт и резервное копирование

До добавления таблиц необходимо расширить privacy lifecycle в том же изменении схемы/API:

- `PrivacyRepository.export_user_data()` включает личные заметки, задачи, tags, task-tag links, checklist items, dependencies и личные relations. Секреты и внутренние auth credentials не экспортируются.
- `delete_user_account()` удаляет личные объекты и все дочерние структуры транзакционно через FK cascade либо явно в одной транзакции. Shared event data и существующая политика anonymization остаются неизменными.
- Account-erasure tombstone остаётся обязательным до destructive transaction; восстановление старого backup повторно применяет tombstone.
- SQLite online backup API автоматически включает новые таблицы; тест восстановления обязан проверить целостность FK и отсутствие удалённых аккаунтов/их личных объектов после replay erasure ledger.
- Добавить тесты экспорта, каскадного удаления, восстановления из старого backup и foreign_key_check.

## 8. Offline и конкурентные изменения

Не подключать личные объекты к существующему `event_sync_state` и не расширять event Offline Sync командами `personal.*` без отдельного дизайна. Текущая revision scope привязана к встрече и её участникам.

Первая версия личных объектов работает online. Если клиент хранит локальные черновики, они не считаются синхронизированными серверными данными и должны быть явно отделены от подтверждённого состояния.

Будущий offline sync проектируется отдельно: user-scoped revision scope, idempotency key + canonical payload, live authorization перед replay, conflict policy между устройствами, удаление/отзыв доступа, purge local cache/outbox при account deletion. Для online concurrency уже сейчас использовать `version`/expected_version.

## 9. Последовательность реализации

1. Согласовать этот контракт и API schemas.
2. Добавить domain validators и unit/property tests для date-only, лимитов, priority, tag normalization и DAG dependencies.
3. Реализовать repositories и application services с owner-scoped SQL и транзакциями; сначала PersonalNote, затем PersonalTask.
4. Добавлены append-only migration 26 (PersonalNote) и migration 27 (PersonalTask, tags, checklist items, dependencies) с FK, CHECK, UNIQUE, indexes и cascade semantics. Покрыты upgrade, failure atomicity и foreign_key_check.
5. Account export/erasure и backup/restore integration tests расширены для личных заметок и задач.
6. Добавлены authenticated API routes для PersonalNote и PersonalTask; integration tests проверяют owner-only ACL, version conflicts, пагинацию и блокировки зависимостей.
7. Подключить HTML/UI блоки к API; локальное хранилище не становится источником истины.
8. Связи личных объектов и offline sync включать отдельными проверяемыми подэтапами после базового CRUD.

## 10. Что намеренно остаётся вне текущей реализации

- В основном интерфейсе добавлен базовый раздел личных заметок и задач с CRUD, пагинацией, тегами, зависимостями и чек-листом. Полное визуальное и функциональное соответствие HTML-прототипу ещё не завершено.
- Нет общего sharing/ACL, передачи владения, project domain, materials domain и personal↔event links.
- Нет подключения личных объектов к event Offline Sync; online API остаётся единственным серверным источником истины.
- `EventNote`, `EventTask`, их ACL, revision model и текущий Offline Sync не расширялись личными объектами.

Следующий этап — визуальная и интерактивная проверка dashboard, затем расширение оставшихся возможностей прототипа. Relations и user-scoped offline sync остаются отдельными этапами. `main` не изменялась.
