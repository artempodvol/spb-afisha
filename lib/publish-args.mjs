// Разбор аргументов публикатора. Вынесено из publish.mjs, чтобы покрыть тестом:
// раньше при отсутствии --image первый текстовый файл молча выпадал.
export function parseArgs(argv) {
    const args = argv.slice(2);
    let imagePath = null;
    const textPaths = [];

    for (let index = 0; index < args.length; index += 1) {
        const arg = args[index];
        if (arg === '--image') {
            imagePath = args[index + 1] ?? null;
            index += 1;
            continue;
        }
        if (arg === '--retry-unknown' || arg === '--dry-run') continue;
        if (arg.startsWith('--')) continue;
        textPaths.push(arg);
    }

    return {
        textPaths,
        imagePath,
        retryUnknown: args.includes('--retry-unknown'),
        dryRun: args.includes('--dry-run'),
    };
}
