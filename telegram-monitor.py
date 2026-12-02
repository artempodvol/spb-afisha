#!/usr/bin/env python3
"""
Мониторинг личных папок Telegram («Афиша») через пользовательский MTProto.

Почему не Bot API: боты не видят папки (dialog filters) и не читают каналы,
где они не админы. Папки доступны только пользовательской сессии.

Что нужно:
  1. api_id и api_hash с https://my.telegram.org → API development tools
  2. pip install telethon
  3. Рабочий маршрут до Telegram: из этой сети api.telegram.org и t.me
     недоступны (TCP-таймаут), поэтому нужен SOCKS5/MTProxy или VPN.
     Прокси задаётся переменными TG_PROXY_HOST / TG_PROXY_PORT.

Запуск:
  python telegram-monitor.py --folder "Афиша" --limit 100 > posts.jsonl

Каждая строка — один пост: канал, id, дата, текст, ссылка.
Дальше его читает sources/telegram-user.mjs или любой парсер.
"""
import argparse
import asyncio
import json
import os
import sys

try:
    from telethon import TelegramClient
    from telethon.tl.functions.messages import GetDialogFiltersRequest
except ImportError:
    sys.exit("Нужен telethon: pip install telethon")


def folder_title(folder) -> str:
    """В новых слоях title — TextWithEntities, в старых — строка."""
    title = getattr(folder, "title", "")
    return getattr(title, "text", title) or ""


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--folder", default="Афиша")
    parser.add_argument("--limit", type=int, default=100, help="постов с канала")
    args = parser.parse_args()

    api_id = int(os.environ["TG_API_ID"])
    api_hash = os.environ["TG_API_HASH"]
    session = os.environ.get("TG_SESSION", "afisha_monitor")

    proxy = None
    if os.environ.get("TG_PROXY_HOST"):
        from telethon.network import ConnectionTcpMTProxyRandomizedIntermediate  # noqa: F401
        proxy = (
            "socks5" if os.environ.get("TG_PROXY_TYPE", "socks5") == "socks5" else "http",
            os.environ["TG_PROXY_HOST"],
            int(os.environ.get("TG_PROXY_PORT", "1080")),
            True,
        )

    client = TelegramClient(session, api_id, api_hash, proxy=proxy)
    await client.start()

    filters = await client(GetDialogFiltersRequest())
    target = next((f for f in filters if folder_title(f).lower() == args.folder.lower()), None)
    if target is None:
        names = ", ".join(folder_title(f) for f in filters if folder_title(f))
        sys.exit(f"Папка «{args.folder}» не найдена. Есть: {names}")

    peers = list(getattr(target, "include_peers", [])) + list(getattr(target, "pinned_peers", []))
    print(f"# папка «{folder_title(target)}»: {len(peers)} чатов", file=sys.stderr)

    for peer in peers:
        try:
            entity = await client.get_entity(peer)
            async for message in client.iter_messages(entity, limit=args.limit):
                if not message.message:
                    continue
                print(json.dumps({
                    "channel": getattr(entity, "username", None) or str(entity.id),
                    "title": getattr(entity, "title", ""),
                    "id": message.id,
                    "date": message.date.isoformat(),
                    "text": message.message,
                    "url": f"https://t.me/{getattr(entity, 'username', '')}/{message.id}"
                    if getattr(entity, "username", None) else None,
                }, ensure_ascii=False))
        except Exception as error:  # канал мог быть удалён или заблокирован
            print(f"# пропуск {peer}: {error}", file=sys.stderr)


if __name__ == "__main__":
    asyncio.run(main())
