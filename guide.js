'use strict';
// In-app guide content (English). Mirrors GUIDE.md.
window.MF_GUIDE = [
 ['Overview', 'Live CPU, memory, swap, disk, network, load, uptime, temperature and battery (when the hardware reports them), with history charts for CPU, memory and network. Use Pause to freeze sampling and the interval selector to change refresh speed. Export saves the recorded history as CSV or JSON.'],
 ['Processes', 'Search by name, command or PID. Click a column heading to sort. Select a row for detail. Ending a process always requires explicit confirmation in a dialog that names the PID and signal. SIGTERM asks the process to exit; SIGKILL forces it and can lose unsaved data in that program. Processes owned by other users cannot be ended without administrator rights, which MonitorForge never requests.'],
 ['Disks and network', 'Mounted filesystems with used and available space, and each network interface with current receive/transmit rates and totals since boot. Loopback is excluded from the headline rates.'],
 ['Alerts', 'Set thresholds for CPU, memory, root disk, temperature and swap. When a value reaches its threshold, MonitorForge records an alert and, if enabled, shows a desktop notification. Each alert type repeats at most once every five minutes.'],
 ['Settings and accessibility', 'Refresh interval, reduced motion, and notifications are saved on this device only. The interface supports keyboard navigation, visible focus, readable type, and respects the system reduced-motion preference.'],
 ['Data and safety', 'MonitorForge reads standard Linux system files (/proc, /sys) and the df command output. It sends no data over the network, stores only your settings locally, and never ends a process without your explicit confirmation. On close, all sampling timers and helper processes are stopped.'],
 ['Pro and sponsorship', 'A Pro tier and sponsorship path are planned architecture only in this release. There is no checkout, no wallet address, and no paid feature is required to use the monitor. Details will be published by A.R.J when available.'],
 ['Troubleshooting', 'If temperature or battery shows a dash, the hardware or virtual machine does not expose that sensor. If process CPU shows 0% on first load, wait for the second sample: percentages are measured between samples. If a process cannot be ended, check its owner in the detail panel.'],
 ['Contributors', 'Verified bug reporters may opt in to be credited by name and GitHub profile as development contributors. A.R.J remains the owner. No credit is added without verification and explicit consent.'],
];
