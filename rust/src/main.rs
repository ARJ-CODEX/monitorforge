// MonitorForge process scanner (A.R.J). Reads /proc only; never signals.
// Output: one JSON object per line: pid, comm, state, ppid, ticks, startTicks, threads, rss, uid, cmdline.
use std::fs;

fn esc(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out
}

fn main() {
    let page = 4096u64;
    let mut entries: Vec<_> = match fs::read_dir("/proc") {
        Ok(d) => d.flatten().collect(),
        Err(_) => return,
    };
    entries.sort_by_key(|e| e.file_name());
    let mut out = String::new();
    for e in entries {
        let name = e.file_name();
        let name = name.to_string_lossy();
        if name.is_empty() || !name.bytes().all(|b| b.is_ascii_digit()) { continue; }
        let base = format!("/proc/{}", name);
        let stat = match fs::read_to_string(format!("{}/stat", base)) { Ok(s) => s, Err(_) => continue };
        let open = match stat.find('(') { Some(v) => v, None => continue };
        let close = match stat.rfind(')') { Some(v) if v > open => v, _ => continue };
        let pid: u64 = match stat[..open].trim().parse() { Ok(v) if v > 0 => v, _ => continue };
        let comm: String = stat[open + 1..close].chars().take(128).collect();
        let rest: Vec<&str> = stat[close + 2..].split_whitespace().collect();
        if rest.len() < 22 { continue; }
        let num = |i: usize| rest.get(i).and_then(|v| v.parse::<i64>().ok()).unwrap_or(0);
        let ticks = num(11).saturating_add(num(12));
        let rss = (num(21).max(0) as u64).saturating_mul(page);
        let mut uid: i64 = -1;
        if let Ok(status) = fs::read_to_string(format!("{}/status", base)) {
            for line in status.lines() {
                if let Some(v) = line.strip_prefix("Uid:") {
                    uid = v.split_whitespace().next().and_then(|x| x.parse().ok()).unwrap_or(-1);
                    break;
                }
            }
        }
        let cmdline = fs::read(format!("{}/cmdline", base))
            .map(|b| {
                let s = String::from_utf8_lossy(&b).replace('\0', " ");
                s.chars().filter(|c| !c.is_control()).collect::<String>()
                    .split_whitespace().collect::<Vec<_>>().join(" ")
                    .chars().take(400).collect::<String>()
            })
            .unwrap_or_default();
        out.push_str(&format!(
            "{{\"pid\":{},\"comm\":\"{}\",\"state\":\"{}\",\"ppid\":{},\"ticks\":{},\"startTicks\":{},\"threads\":{},\"rss\":{},\"uid\":{},\"cmdline\":\"{}\"}}\n",
            pid, esc(&comm), esc(&rest[0].chars().take(2).collect::<String>()),
            num(1), ticks, num(19), num(17), rss, uid, esc(&cmdline)
        ));
    }
    print!("{}", out);
}
