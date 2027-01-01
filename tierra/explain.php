<?php
// Asks Gemini to explain one creature's code, for the Explain link on this page.
// It accepts nothing but genomes, or for a takeover genomes and the numbers measured on them, so
// it can't be used as a general chatbot. Each answer is saved and reused, and new answers are
// limited per day and per visitor.

const OPS = ['nop_0', 'nop_1', 'or1', 'shl', 'zero', 'if_cz', 'sub_ab', 'sub_ac', 'inc_a', 'inc_b', 'dec_c', 'inc_c',
    'push_ax', 'push_bx', 'push_cx', 'push_dx', 'pop_ax', 'pop_bx', 'pop_cx', 'pop_dx', 'jmp', 'jmpb', 'call', 'ret',
    'mov_cd', 'mov_ab', 'mov_iab', 'adr', 'adrb', 'adrf', 'mal', 'divide'];
const PROMPT_VERSION = 3;   // raise this when the wording changes, so old saved answers are not reused
const TAKEOVER_VERSION = 1;
const RULES = <<<'TXT'
You explain creatures from Tierra, Tom Ray's artificial life system, to curious readers. Work only from the code and these rules.

Registers ax bx cx dx, a 10-slot stack, no operands. All creatures share one memory: any may read or run any cell, but write only in its own block and its unborn child's. A run of nop_0/nop_1 after jmp, jmpb, call, adr, adrb or adrf is a template: the search finds the nearest opposite pattern (0 for 1), possibly inside a neighbour, and the result is the address just past it. adr/adrb/adrf (both ways/back/forward): ax = that address, cx = template length. jmp (both ways), jmpb (back) and call (both ways) go there; call also pushes a return address, ret pops one. After adr, or a failed search, the template's nops just run. or1: flip the low bit of cx. shl: cx*2. zero: cx=0. if_cz: run the next instruction only if cx is 0, otherwise skip it. sub_ab: cx=ax-bx. sub_ac: ax=ax-cx. inc_a inc_b inc_c dec_c: add or take 1. push_/pop_: stack. mov_cd: dx=cx. mov_ab: bx=ax. mov_iab: copy the instruction at address bx to address ax. mal: allocate cx cells for a child, ax = its address. divide: release the child. A creature that runs past its last instruction carries on into whatever is next in memory. Creatures are packed side by side, usually next to others of the same or a similar kind, so the cells just before a creature are often the end of a creature like it. Nearest is counted from the instruction in every direction it searches, so for jmp and call compare the match ahead with one just before the creature's first cell. Using a neighbour's template as a marker is not the same as running a neighbour's code: a creature can need the marker and still copy itself entirely with its own instructions.

The question lists where every template search lands. Those results come from the simulator's own search rules and are exact, for a creature with others of its kind on both sides: use them and never work out a landing place yourself. A ret goes to the address the latest unreturned call pushed, so follow the run through calls and returns, and past the first birth, before saying that anything is never reached or that a loop never ends.

Say in plain English how it finds its start and end and works out its length, how it gets copied, whether it runs only its own code or needs a neighbour's, whether it relies on a neighbour's marker, and anything clever or useless in it. Refer to instructions by number. Lead with one sentence that sums it up. Use at most 300 words, in short paragraphs separated by blank lines. Plain text only: no headings, lists, bold or other markup. If you are unsure of something, say so.
TXT;
// Replaces the last paragraph of RULES when the question is why one kind took over from another.
const TAKEOVER_TASK = <<<'TXT'
You are told that one kind of creature, "the new kind", has taken over from "the old kind" as the commonest in a world, and given the code of both, sometimes of related kinds, and measurements. All creatures get equal processor time, so a kind that needs fewer instructions for each accurate copy of itself breeds faster. A parasite is a kind that runs code outside its own block to copy itself. In the trials, a few of a parasite were put into a world holding only one host, and the numbers are how many were left at the end.

Explain why the new kind succeeded. Say which instructions differ, what the difference does when the code runs, and how that fits the measurements. If a trial shows a parasite failing on one host and living on another, find the template in the parasite and the marker in the host that explain it. Keep what was measured apart from what you infer. If the figures show no real advantage, say that it may be luck; do not invent a reason. Refer to instructions by number and say whose they are. Lead with one sentence that sums it up. Use at most 300 words, in short paragraphs separated by blank lines. Plain text only: no headings, lists, bold or other markup. If you are unsure of something, say so.
TXT;
const ROLES = ['new' => 'The new kind', 'old' => 'The old kind', 'base' => 'An ancestor of the new kind', 'before' => 'An earlier host', 'host' => 'The commonest host at the time', 'guest' => 'The commonest parasite at the time'];

function reply(int $status, array $body): void {
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    echo json_encode($body, JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

// Where the template search at $ip lands, by the same rules as seek() in sim.js: [address, template
// length], or null if it fails. $cell gives the opcode at any address, 0 being the creature's first cell.
function seek(callable $cell, int $ip, int $dir): ?array {
    $t = $ip + 1;
    $want = [];
    while (count($want) < 10 && $cell($t + count($want)) < 2) $want[] = 1 - $cell($t + count($want));
    $n = count($want);
    if ($n === 0) return null;
    $match = function (int $at) use ($cell, $want): bool {
        foreach ($want as $k => $v) if ($cell($at + $k) !== $v) return false;
        return true;
    };
    for ($d = 0; $d < 400; $d++) {
        if ($dir >= 0 && $match($t + $n + $d)) return [$t + 2 * $n + $d, $n];
        if ($dir <= 0 && $match($ip - $n - $d)) return [$ip - $d, $n];
    }
    return null;
}

// Every template search in the code and its result, as lines for Gemini. The creature sits among
// its own kind, or among $host's if that is given.
function searches(string $code, ?string $host = null): array {
    $ops = array_map(fn($ch) => ord($ch) - 48, str_split($code));
    $size = count($ops);
    $whole = $size < 250;   // the page cuts longer code at 250, so what follows is unknown
    $near = $host === null ? $ops : array_map(fn($ch) => ord($ch) - 48, str_split($host));
    $len = count($near);
    // The neighbour's instruction number for an address outside the creature itself.
    $there = fn(int $a): int => ((($a < 0 ? $a : $a - $size) % $len) + $len) % $len;
    $cell = fn(int $i): int => $i >= 0 && $i < $size ? $ops[$i] : ($whole && $len < 250 ? $near[$there($i)] : 99);
    $place = function (int $a) use ($size, $host, $len, $there): string {
        if ($a >= 0 && $a < $size) return "$a";
        if ($host !== null) return 'instruction ' . $there($a) . ($a < 0 ? ' of a host before it' : ' of a host after it');
        $k = (($a % $size) + $size) % $size;
        return $a < 0 ? "instruction $k of a creature before it" : ($a < 2 * $size ? "instruction $k of the creature after it" : "instruction $k of a creature further on");
    };
    $dirs = [20 => 0, 21 => -1, 22 => 0, 27 => 0, 28 => -1, 29 => 1];
    $lines = [];
    foreach ($ops as $ip => $op) {
        if (!isset($dirs[$op])) continue;
        $name = "$ip " . OPS[$op];
        $hit = seek($cell, $ip, $dirs[$op]);
        if (!$hit) { $lines[] = "$name: finds no match" . ($whole ? '' : ' in the part shown') . ', so it does nothing'; continue; }
        [$to, $n] = $hit;
        $from = $to - $n;
        $marker = $n === 1 ? 'the marker at ' . $place($from) : 'the marker at ' . $place($from) . ' to ' . $place($to - 1);
        if ($op >= 27) $lines[] = "$name: finds $marker, so ax = $to" . ($to === 0 ? ' (its own first cell)' : ($to === $size && $whole ? ' (just past its own last cell)' : '')) . " and cx = $n";
        else $lines[] = "$name: finds $marker and goes to " . $place($to) . ($op === 22 ? ', pushing ' . ($ip + 1) . ' as the return address' : '');
    }
    return $lines;
}

// One creature's code and where its searches land, as text for Gemini.
function describe(string $code): string {
    $lines = [];
    foreach (str_split($code) as $i => $ch) $lines[] = $i . ' ' . OPS[ord($ch) - 48];
    $found = searches($code);
    return (strlen($code) === 250 ? 'at least 250' : strlen($code)) . " instructions long. Its code, numbered from 0:\n" . implode(', ', $lines)
        . "\n\nWhere its template searches land:\n" . ($found ? implode("\n", $found) : 'It has none.');
}

// Checks a takeover sent by the page, letting through only genomes, known role names and whole
// numbers in range. Returns the question for Gemini, or null if anything is out of place.
function takeover($t): ?string {
    $code = fn($c) => is_string($c) && preg_match('/\A[0-O]{12,250}\z/', $c);
    $whole = fn($n, $max) => is_int($n) && $n >= 0 && $n <= $max;
    if (!is_array($t) || !is_array($codes = $t['codes'] ?? null) || !isset($codes['new'], $codes['old'])) return null;
    foreach ($codes as $role => $c) if (!isset(ROLES[$role]) || !$code($c)) return null;
    $q = '';
    foreach (ROLES as $role => $name) if (isset($codes[$role])) $q .= "$name is " . describe($codes[$role]) . "\n\n";
    $base = $t['base'] ?? null;
    if ($base !== null) {
        if (!is_string($base) || !isset($codes[$base])) return null;
        $q .= 'The last successful ancestor of the new kind is: ' . ROLES[$base] . ".\n\n";
    }
    if (!is_array($t['figures'] ?? null)) return null;
    $q .= "Measured while the lead changed hands:\n";
    foreach (['new', 'old'] as $role) {
        $f = $t['figures'][$role] ?? null;
        if ($f === null) { $q .= ROLES[$role] . ": too few births to measure.\n"; continue; }
        if (!is_array($f) || count($f) !== 5 || array_keys($f) !== range(0, 4)) return null;
        foreach ($f as $i => $n) if (!$whole($n, $i < 2 ? 100000000 : 100)) return null;
        $q .= ROLES[$role] . ": $f[0] instructions run for each accurate copy of itself, $f[1] for each birth of any kind, $f[2]% of its children accurate copies. $f[3]% of its turns began inside a living neighbour and $f[4]% in code left behind by dead creatures.\n";
    }
    $tests = $t['tests'] ?? [];
    if (!is_array($tests) || count($tests) > 4) return null;
    if ($tests) $q .= "\nTrials, 20 put in each time:\n";
    foreach ($tests as $x) {
        if (!is_array($x) || count($x) !== 3 || !is_string($x[0] ?? null) || !is_string($x[1] ?? null) || !isset($codes[$x[0]], $codes[$x[1]]) || !is_array($x[2] ?? null) || !$x[2] || count($x[2]) > 3) return null;
        foreach ($x[2] as $n) if (!$whole($n, 70000)) return null;
        $jumps = array_filter(searches($codes[$x[1]], $codes[$x[0]]), fn($l) => preg_match('/^\d+ (jmp|call)/', $l));
        $q .= ROLES[$x[1]] . ' as the parasite, with this host: ' . ROLES[$x[0]] . '. Left at the end: ' . implode(', ', $x[2])
            . '. With that host on both sides, its jumps land like this: ' . ($jumps ? implode('; ', $jumps) : 'it has none') . ".\n";
    }
    return $q;
}

// Counts a new answer against the limits, before Gemini is called. Returns a message if over.
function overLimit(string $file, array $config): ?string {
    $h = fopen($file, 'c+');
    if (!$h || !flock($h, LOCK_EX)) return 'Explain is unavailable just now.';
    $u = json_decode((string) stream_get_contents($h), true);
    $day = gmdate('Y-m-d'); $hour = gmdate('H');
    if (!is_array($u) || ($u['day'] ?? '') !== $day) $u = ['day' => $day, 'count' => 0, 'hour' => $hour, 'ips' => []];
    if ($u['hour'] !== $hour) { $u['hour'] = $hour; $u['ips'] = []; }
    $ip = substr(hash_hmac('sha256', $_SERVER['REMOTE_ADDR'] ?? '', $config['key']), 0, 16);
    $mine = $u['ips'][$ip] ?? 0;
    $over = null;
    if ($u['count'] >= $config['per_day']) $over = "That's all the new explanations for today. Please try again tomorrow.";
    elseif ($mine >= $config['per_ip_hour']) $over = "You've asked for a lot of explanations. Please try again in an hour.";
    else { $u['count']++; $u['ips'][$ip] = $mine + 1; rewind($h); ftruncate($h, 0); fwrite($h, json_encode($u)); fflush($h); }
    flock($h, LOCK_UN); fclose($h);
    return $over;
}

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') reply(405, ['error' => 'Use the Explain link on the page.']);
if (!in_array($_SERVER['HTTP_SEC_FETCH_SITE'] ?? 'same-origin', ['same-origin'], true)) reply(403, ['error' => 'Use the Explain link on the page.']);
$in = json_decode((string) file_get_contents('php://input', false, null, 0, 6000), true);
$code = is_array($in) ? ($in['code'] ?? null) : null;
$about = null;
if (is_array($in) && isset($in['takeover'])) {
    $about = takeover($in['takeover']);
    if ($about === null) reply(400, ['error' => "That isn't a takeover."]);
} elseif (!is_string($code) || !preg_match('/\A[0-O]{12,250}\z/', $code)) reply(400, ['error' => "That isn't a creature's code."]);

$dir = __DIR__ . '/private';
$config = is_file("$dir/config.php") ? require "$dir/config.php" : null;
if (!is_array($config) || empty($config['key']) || strpos($config['key'], 'PASTE') === 0) reply(503, ['error' => 'Explain is not set up yet.', 'setup' => true]);
$config += ['model' => 'gemini-helium', 'per_day' => 40, 'per_ip_hour' => 8, 'endpoint' => 'https://generativelanguage.googleapis.com/v1beta/interactions'];

$cache = "$dir/cache";
if (!is_dir($cache) && !@mkdir($cache, 0700) && !is_dir($cache)) { error_log('explain.php: cannot create private/cache'); reply(500, ['error' => 'Explain is unavailable just now.']); }
$saved = "$cache/" . hash('sha256', ($about !== null ? 'takeover ' . TAKEOVER_VERSION : PROMPT_VERSION) . '|' . $config['model'] . '|' . ($about ?? $code)) . '.txt';
if (is_file($saved)) reply(200, ['text' => file_get_contents($saved)]);

$over = overLimit("$cache/usage.json", $config);
if ($over !== null) reply(429, ['error' => $over]);

$question = $about ?? 'The creature is ' . describe($code);
$rules = $about === null ? RULES : substr(RULES, 0, strrpos(RULES, "\n\n")) . "\n\n" . TAKEOVER_TASK;

set_time_limit(120);
$c = curl_init($config['endpoint']);
curl_setopt_array($c, [
    CURLOPT_POST => true, CURLOPT_RETURNTRANSFER => true, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => 100,
    CURLOPT_HTTPHEADER => ['Content-Type: application/json', 'x-goog-api-key: ' . $config['key']],
    CURLOPT_POSTFIELDS => json_encode([
        'model' => $config['model'], 'system_instruction' => $rules, 'input' => $question, 'store' => false,
        'generation_config' => ['thinking_level' => 'low', 'max_output_tokens' => 12000],
    ]),
]);
$raw = curl_exec($c); $status = curl_getinfo($c, CURLINFO_HTTP_CODE); $err = curl_error($c);
$took = curl_getinfo($c, CURLINFO_TOTAL_TIME); $connect = curl_getinfo($c, CURLINFO_APPCONNECT_TIME);
$out = is_string($raw) ? json_decode($raw, true) : null;
$text = '';
foreach (($out['steps'] ?? []) as $step)
    if (($step['type'] ?? '') === 'model_output')
        foreach (($step['content'] ?? []) as $part) if (($part['type'] ?? '') === 'text') $text .= $part['text'];
$text = trim($text);
$ok = $status === 200 && $text !== '' && ($out['status'] ?? '') === 'completed';
// One line per request to Gemini, never the key or the visitor's address. Starts afresh at 200 KB.
$log = "$cache/log.txt";
$note = sprintf("%s %s size=%d http=%d status=%s total=%.1fs connect=%.1fs in=%s thought=%s out=%s %s", gmdate('Y-m-d H:i:s'), $ok ? 'ok' : 'FAILED', $about === null ? strlen($code) : 0, $status,
    $out['status'] ?? '-', $took, $connect, $out['usage']['total_input_tokens'] ?? '-', $out['usage']['total_thought_tokens'] ?? '-', $out['usage']['total_output_tokens'] ?? '-',
    preg_replace('/\s+/', ' ', substr($err . ' ' . ($out['error']['message'] ?? ''), 0, 300)));
@file_put_contents($log, rtrim($note) . "\n", LOCK_EX | (@filesize($log) > 200000 ? 0 : FILE_APPEND));
if (!$ok) {
    reply(502, ['error' => "Gemini didn't answer. Please try again in a minute."]);
}
file_put_contents($saved, $text, LOCK_EX);
reply(200, ['text' => $text]);
