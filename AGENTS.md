# Инструкции для агента

Этот проект — ежедневный выпуск «Что поделать на этой неделе» в канал MAX
и публичная страница афиши Петербурга.

**Начни с [`handoff/README.md`](handoff/README.md).** Там текущее состояние,
инварианты и карта файлов. Дальше по порядку:

| Файл | О чём |
|---|---|
| [`handoff/ARCHITECTURE.md`](handoff/ARCHITECTURE.md) | поток данных, контракт события, схема базы, отбор, рендер |
| [`handoff/PITFALLS.md`](handoff/PITFALLS.md) | 20 реальных грабель и известных багов |
| [`handoff/OPERATIONS.md`](handoff/OPERATIONS.md) | команды, секреты, планировщик, восстановление |
| [`handoff/DECISIONS.md`](handoff/DECISIONS.md) | почему сделано именно так (ADR) |
| [`handoff/SOURCES.md`](handoff/SOURCES.md) | источники: что дают, как парсятся, где лимиты |
| [`handoff/CONNECT-SOCIAL.md`](handoff/CONNECT-SOCIAL.md) | как подключить VK и Telegram |
| [`handoff/PREFERENCES.md`](handoff/PREFERENCES.md) | вкусы: профиль, ползунки, лайки, обучение |
| [`handoff/MVP.md`](handoff/MVP.md) | что готово, что осталось, критерии «сломано» |
| [`handoff/BACKLOG.md`](handoff/BACKLOG.md) | что делать дальше, по приоритетам |
| [`API-RESEARCH.md`](API-RESEARCH.md) | разбор API площадок и цен |
| [`WORKLOG.md`](WORKLOG.md) | хронология по раундам |

## Жёсткие правила

1. **Не выдумывать факты.** Нет цены — «цену уточнить по ссылке». Нет часов —
   не писать часов. Это важнее красоты.
2. **Секреты только в DPAPI** (`%LOCALAPPDATA%\MaxChatPublisher\`) или в env.
   В репозиторий — никогда. Он публичный.
3. **Личные координаты** — только в `config.local.mjs` (в `.gitignore`).
4. **`docs/` — корень GitHub Pages.** Только `index.html` и `events.json`.
   Документацию класть в `handoff/`.
5. **Публикация необратима.** Перед `-Publish` всегда прогонять черновик и
   смотреть `out/digest-*.txt` глазами.
6. **KudaGo не распараллеливать** — 429. **В `/api` Яндекс Афиши не лезть** —
   запрещено robots.txt.
7. **GPT в ежедневной цепи не нужен.** Сбор — детерминированные адаптеры.

## Быстрая проверка, что всё живо

```powershell
node collect.mjs        # все источники ok, kept > 0
node build.mjs          # 5–8 планов, карточки полные
node site.mjs           # страница не опустела
node --test             # 18 тестов ядра
```

Подробный чек-лист — в `handoff/OPERATIONS.md`.
