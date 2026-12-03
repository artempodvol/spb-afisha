# Операции: как запускать, чинить и проверять

## Команды

```powershell
cd "C:\Users\Артём\Documents\ChatGPT\dev"

node collect.mjs                  # сбор (4–5 минут из-за Афиши и KudaGo)
node build.mjs                    # выпуск в out/, ничего не отправляет
node site.mjs                     # docs/index.html + docs/events.json
node hero.mjs out/digest-<дата>.json out/hero.jpg   # фото шапки (обычно вызывает run-daily)
pwsh -File New-DigestImage.ps1 -JsonPath out/digest-<дата>.json [-HeroPath out/hero.jpg]
node publish.mjs out/digest-<дата>-1.txt --image out/digest-<дата>.png
pwsh -File run-daily.ps1            # весь цикл, черновик
pwsh -File run-daily.ps1 -Publish   # весь цикл с публикацией в MAX
node search.mjs --check             # какие поисковые провайдеры настроены
```

Отладочные переключатели: `KUDAGO=off`, `AFISHA=off`, `ARTMUZA=off`,
`TELEGRAM=off`, `AFISHA_PAGES=40`, `DIGEST_LIMIT=6`, `DIGEST_MEMORY_DAYS=3`.

## Секреты

Все — вне репозитория, в `%LOCALAPPDATA%\MaxChatPublisher\` (DPAPI, шифруются
под учёткой пользователя):

| Файл | Что | Переменная, которую перекрывает |
|---|---|---|
| `token.dpapi` | токен бота MAX | `MAX_BOT_TOKEN` |
| `timepad.dpapi` | токен Timepad | `TIMEPAD_TOKEN` |
| `ymaps.dpapi` | ключ API Поиска по организациям | `YANDEX_MAPS_KEY` |

Записать новый секрет:

```powershell
"СЕКРЕТ" | ConvertTo-SecureString -AsPlainText -Force |
  ConvertFrom-SecureString |
  Set-Content "$env:LOCALAPPDATA\MaxChatPublisher\timepad.dpapi" -NoNewline
```

Читает их `run-daily.ps1` (обязательно с `.Trim()` — см. `PITFALLS.md` №3).

Личные координаты дома/работы — `config.local.mjs` в корне (в `.gitignore`).

## Планировщик

```powershell
Get-ScheduledTask -TaskName 'MAX digest' | Select-Object TaskName,State
(Get-ScheduledTask -TaskName 'MAX digest').Triggers
Start-ScheduledTask -TaskName 'MAX digest'      # запустить сейчас
Unregister-ScheduledTask -TaskName 'MAX digest' -Confirm:$false

# создать заново
$root = "C:\Users\Артём\Documents\ChatGPT\dev"
$action = New-ScheduledTaskAction -Execute 'D:\0_Programms\7\pwsh.exe' `
  -Argument ('-NoProfile -ExecutionPolicy Bypass -File "{0}" -Publish' -f (Join-Path $root 'run-daily.ps1')) `
  -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -Daily -At '08:00'
Register-ScheduledTask -TaskName 'MAX digest' -Action $action -Trigger $trigger `
  -Settings (New-ScheduledTaskSettingsSet -StartWhenAvailable -RunOnlyIfNetworkAvailable `
    -ExecutionTimeLimit (New-TimeSpan -Minutes 40) -MultipleInstances IgnoreNew) -Force
```

## Логи

`logs/YYYY-MM-DD.log` — построчный лог прогона, `logs/YYYY-MM-DD-collect.json` —
отчёт сбора (статусы источников, сколько найдено/оставлено).

Что смотреть первым:

```powershell
Get-Content logs\2026-12-02.log -Tail 40
Select-String -Path logs\2026-12-02.log -Pattern 'ОШИБКА|не удалось|Не удалось|пропущен'
```

`checks` в базе дублирует статусы обходов:

```powershell
node -e "import('./lib/db.mjs').then(({db}) => console.table(db.prepare('SELECT * FROM checks ORDER BY checked DESC LIMIT 10').all()))"
```

## Чек-лист после любого изменения

1. `node collect.mjs` — в отчёте все источники `ok`, `kept` не ноль.
2. `node build.mjs` — 5–8 планов, в карточках есть 🗓 📍 🚌 💸 🔗.
3. `node site.mjs` — в `docs/index.html` число событий не упало.
4. `pwsh -File New-DigestImage.ps1 ...` — картинка открывается, текст не обрезан.
5. Только после этого `-Publish`. Публикация необратима.

## Публикация

`publish.mjs` льёт картинку в `/uploads`, затем отправляет текст в
`/messages?chat_id=...`. Бот: `@se15234681_bot`. После успеха помечает события
в `shown` — это влияет на завтрашний выпуск.

Если надо опубликовать вручную, но **без** пометки памяти — удалить блок
`markShown` в конце `publish.mjs` (но тогда событие повторится завтра).

## Страница и GitHub

- Репозиторий: `https://github.com/artempodvol/spb-afisha`, ветка `main`.
- Страница: `https://artempodvol.github.io/spb-afisha/`.
- Авторизация: Windows Credential Manager (`git:https://github.com`), PAT со
  scope `repo`, `workflow`. `GIT_TERMINAL_PROMPT=0` обязателен для неинтерактивного пуша.
- Workflow `.github/workflows/pages.yml` **только деплоит** `docs/`. Сборку не делает.
- `run-daily.ps1 -Publish` после публикации делает `git add docs`, commit, push.

Проверить, что страница жива:

```powershell
(Invoke-WebRequest 'https://artempodvol.github.io/spb-afisha/' -UseBasicParsing).Content.Length
```

## Как добавить новый источник

1. Создать `sources/<имя>.mjs` с единственным экспортом `collect()`.
2. Вернуть массив объектов по контракту из `ARCHITECTURE.md` (минимум: `source`,
   `category`, `title`, `start`).
3. Подключить в `collect.mjs`: импорт + строка в `SOURCES` с флагом `enabled`.
4. Прогнать `node sources/<имя>.mjs`-подобным скриптом (или временно
   `KUDAGO=off AFISHA=off ... node collect.mjs`) и глазами проверить даты/цены.
5. Записать в `SOURCES.md`: что даёт, как парсится, какие лимиты и подводные камни.

## Восстановление

- **База битая/удалили `.data/`** — не страшно, это кэш: `node collect.mjs`
  соберёт заново. Потеряются `shown` (память выпусков) и кэш еды.
- **Токен протух** — перезаписать DPAPI-файл и запустить `run-daily.ps1` вручную.
- **Источник отдаёт 0** — проверить `logs/*-collect.json`. Если 429 — подождать
  и перезапустить; прунинг в этот раз не сработает (это защита, см. `PITFALLS.md` №1).
- **Пуш упал** — пост уже в канале; повторить `git add docs; git commit; git push`.
- **Планировщик не запускался** — проверить `Get-ScheduledTaskInfo`, питание
  (задача с `-StartWhenAvailable`, догонит после включения).

## Кнопка «Сходить» и мост в MAX

На сайте у каждой карточки есть **«Сходить»**: событие попадает в «Мои планы»
(`localStorage`, ключ `afisha-plans`). В диалоге видно календарь месяца и список,
можно скачать `.ics` для любого календаря, скопировать текст для MAX или
поделиться в Telegram.

Прямая отправка в бот MAX со страницы невозможна: токен нельзя класть в
публичный JS. Поэтому есть локальный мост:

```powershell
node tools/plan-relay.mjs      # слушает 127.0.0.1:8787, токен из DPAPI
```

Кнопка «Скопировать для MAX» сначала копирует текст, затем пытается отправить
его на `http://127.0.0.1:8787/plan`. Если мост запущен — сообщение уходит в
канал MAX, если нет — текст остаётся в буфере и подсказка говорит, что запустить.
