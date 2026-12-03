"""Export recent posts from public channels explicitly included in one Telegram folder."""
import argparse
import asyncio
import json
import os
from getpass import getpass
from pathlib import Path


async def run(args):
    from telethon import TelegramClient, errors, functions, types

    api_id = os.environ.get("TG_API_ID")
    api_hash = os.environ.get("TG_API_HASH")
    if not api_id or not api_id.isdecimal() or not api_hash:
        raise SystemExit("Set TG_API_ID and TG_API_HASH locally before running.")
    root = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "MaxChatPublisher"
    root.mkdir(exist_ok=True)
    proxy = ("socks5", "127.0.0.1", args.socks_port) if args.socks_port else None
    client = TelegramClient(str(root / "telegram-user"), int(api_id), api_hash,
                            timeout=12, connection_retries=1, flood_sleep_threshold=0, proxy=proxy)
    await client.connect()
    try:
        if args.login:
            await client.start()
        if args.qr and not await client.is_user_authorized():
            import qrcode

            print("Telegram → Настройки → Устройства → Подключить устройство.")
            login = await client.qr_login()
            for attempt in range(3):
                if attempt:
                    await login.recreate()
                code = qrcode.QRCode(border=2)
                code.add_data(login.url)
                code.print_ascii(invert=True)
                try:
                    await login.wait()
                    break
                except asyncio.TimeoutError:
                    continue
                except errors.SessionPasswordNeededError:
                    await client.sign_in(password=getpass("Пароль двухэтапной проверки Telegram: "))
                    break
        if not await client.is_user_authorized():
            raise SystemExit("Вход не завершён. Запустите скрипт с параметром -Qr ещё раз.")
        filters = (await client(functions.messages.GetDialogFiltersRequest())).filters
        if args.list_folders:
            for item in filters:
                title = getattr(item, "title", None)
                if title:
                    print(getattr(title, "text", title))
            return
        folder = next((item for item in filters
                       if getattr(getattr(item, "title", None), "text", getattr(item, "title", None)) == args.folder), None)
        if folder is None:
            raise SystemExit("Telegram folder not found.")
        chats = []
        seen = set()
        excluded = {item.channel_id for item in getattr(folder, "exclude_peers", []) if isinstance(item, types.InputPeerChannel)}
        for peer in folder.include_peers + folder.pinned_peers:
            if not isinstance(peer, types.InputPeerChannel) or peer.channel_id in seen | excluded:
                continue
            seen.add(peer.channel_id)
            channel = await client.get_entity(peer)
            if not getattr(channel, "broadcast", False) or not getattr(channel, "username", None):
                continue
            messages = [
                {"id": message.id, "type": "message", "date": message.date.isoformat(), "text": message.message}
                async for message in client.iter_messages(channel, limit=30) if message.message
            ]
            chats.append({"name": channel.title, "username": channel.username, "messages": messages})
        if not chats:
            raise SystemExit("The folder has no explicitly added public broadcast channels.")
        args.output.parent.mkdir(parents=True, exist_ok=True)
        temporary = args.output.with_suffix(".tmp")
        temporary.write_text(json.dumps(chats, ensure_ascii=False), encoding="utf-8")
        temporary.replace(args.output)
        print(f"Exported {sum(len(chat['messages']) for chat in chats)} posts from {len(chats)} public channels.")
    finally:
        await client.disconnect()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--folder", default="Афиша")
    parser.add_argument("--list-folders", action="store_true")
    authentication = parser.add_mutually_exclusive_group()
    authentication.add_argument("--login", action="store_true")
    authentication.add_argument("--qr", action="store_true")
    parser.add_argument("--socks-port", type=int)
    parser.add_argument("--output", type=Path, default=Path(os.environ.get("PIPELINE_DATA", ".data")) / "telegram-user/result.json")
    args = parser.parse_args()
    asyncio.run(run(args) if args.qr or args.login else asyncio.wait_for(run(args), timeout=90))
