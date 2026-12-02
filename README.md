# Афиша Петербурга + выпуск в MAX

Страница: **https://artempodvol.github.io/spb-afisha/**
Репозиторий: https://github.com/artempodvol/spb-afisha

Два продукта из одного набора данных:

1. **Страница афиши** (`docs/`) — всё найденное, по дате, с фильтрами и поиском.
   Публикуется на GitHub Pages.
2. **Ежедневный выпуск** `«Что поделать на этой неделе»` — 5–8 планов для двоих,
   текст + инфографика, публикация в канал MAX.

GPT в ежедневной цепи **не участвует**: события собирают детерминированные
адаптеры, отбор и текст — правила и шаблон.

## Запуск

```powershell
node collect.mjs        # обойти источники, обновить .data/pipeline.sqlite
node site.mjs           # docs/index.html + docs/events.json
node build.mjs          # выпуск в out/ (черновик)
node publish.mjs out/digest-<дата>-1.txt --image out/digest-<дата>.png
pwsh -File run-daily.ps1            # весь цикл, черновик
pwsh -File run-daily.ps1 -Publish   # весь цикл с публикацией
```

Публикация идёт через `publish.mjs` (`lib/max.mjs`): Node + корневой сертификат
Минцифры (`max-root.crt`). Локальный `curl` на Windows не подходит — schannel
не принимает эту цепочку.

## Источники

| Адаптер | Что даёт |
|---|---|
| `sources/muzcomedy.mjs` | сеансы Театра музыкальной комедии |
| `sources/avrora.mjs` | сеансы кинотеатра «Аврора» (JSON-LD) |
| `sources/casalatina.mjs` | вечеринки Casa Latina |
| `sources/kudago.mjs` | выставки, игры, активный отдых (только «идёт до») |
| `sources/telegram.mjs` | посты каналов через RSS-мост (см. ограничения в WORKLOG) |
| `sources/vk.mjs` | стены сообществ и поиск по постам с гео (нужен `VK_TOKEN`) |

Добавить площадку = добавить один файл в `sources/` и строку в `collect.mjs`.

## Поиск и соцсети

- `search.mjs` — единый поиск: Yandex Search API v2 → SerpAPI → DuckDuckGo.
  Проверка окружения: `node search.mjs --check`.
- `telegram-monitor.py` — выгрузка постов из личной папки Telegram («Афиша»)
  пользовательской MTProto-сессией; папки ботам недоступны.
- Подробный разбор доступности и цен — в [API-RESEARCH.md](API-RESEARCH.md).

## GitHub Pages

1. Создать репозиторий на GitHub и запушить:
   ```bash
   git remote add origin git@github.com:<user>/<repo>.git
   git push -u origin main
   ```
2. В Settings → Pages выбрать источник **GitHub Actions**.
3. Workflow `.github/workflows/pages.yml` сам пересобирает страницу раз в сутки.

## Секреты

- `MAX_BOT_TOKEN` — переменная окружения или `%LOCALAPPDATA%\MaxChatPublisher\token.dpapi`
  (DPAPI-хранилище, создаётся `Send-MaxWeekendPost.ps1`).
- `MAX_CHAT_ID` — по умолчанию `-81885537267920`.
- `VK_TOKEN` — пока не используется, нужен для `wall.get`.

Подробности решений, грабли и результаты экспериментов — в [WORKLOG.md](WORKLOG.md).
Документация для передачи проекта — в [handoff/](handoff/README.md), начните оттуда.
