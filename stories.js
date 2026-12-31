// Fictional editorial samples. Ages are measured in minutes at the start of a demo.
const stories = [
  {
    id: "a1",
    source: "Aurora Labs",
    icon: "aurora",
    category: "Hardware",
    title: "Aurora unveils the A1 chip for on-device AI inference",
    summary: "Aurora’s new desktop accelerator pairs 16 GB of onboard memory with a 25-watt power budget. In an early test, the A1 ran a 14-billion-parameter coding model at 72 tokens per second, leaving the computer’s graphics card free for other work.",
    detail: "Aurora showed the chip running inside a small workstation. A coding assistant searched a local project and suggested edits while the same machine rendered a 3D scene. The demo ran with the network disconnected.\n\nThe speed figure comes from a single stream of generated text using a four-bit model. Aurora plans to share the test files with developers when the first evaluation boards ship. Independent results are still pending.",
    age: 2
  },
  {
    id: "backup",
    source: "System Alerts",
    icon: "alert",
    category: "Backup",
    title: "Backup paused after a storage drive went offline",
    summary: "The demo archive lost contact with its destination drive halfway through a backup. The previous snapshot is intact. Open the sample report to review the interrupted run, then acknowledge the alert to record that you’ve seen it.",
    detail: "The sample job stopped after copying 48 of 96 folders. Files from the interrupted run remain separate from the last complete snapshot. The example recovery plan starts with checking the drive connection.\n\nAcknowledging this item changes its status on the desk only. This simulation has no connection to a backup service or storage device.",
    age: 5,
    urgent: true,
    ack: true
  },
  {
    id: "rewind",
    source: "Hacker News",
    icon: "hn",
    category: "Developer tools",
    title: "Show HN: I built a time machine for SQLite",
    summary: "A developer built a slider that replays changes to a SQLite database one transaction at a time. Pick a row and the viewer highlights every edit that touched it, making it easier to spot where an import went wrong.",
    detail: "The prototype works on a copy of the database and a transaction history captured by the app. Each stop on the timeline shows two tables side by side, with changed cells marked in color.\n\nThe most requested addition in the sample discussion is a way to compare two points far apart. The author is also testing checkpoints to speed up long jumps through the history.",
    age: 9
  },
  {
    id: "relay",
    source: "Cinderleaf Security",
    icon: "shield",
    category: "Security",
    title: "Cinderleaf patches a sign-in flaw in Relay 4.2",
    summary: "A session could stay active after an administrator revoked access in the fictional Relay console. Cinderleaf has issued a priority update for the 4.2 release line. The sample advisory covers managed installations and teams that host their own console.",
    detail: "The vendor’s example describes a delay between a change in team membership and the point when an open dashboard reflects that change. The fix brings the two events into sync.\n\nThe release note includes an administration checklist and a status indicator for managed sites. All product names, release details and status reports in this advisory are part of the simulation.",
    age: 13,
    urgent: true
  },
  {
    id: "panels",
    source: "r/selfhosted",
    icon: "reddit",
    category: "Home lab",
    title: "An old e-reader gets a second life as a server monitor",
    summary: "A home lab builder turned a retired e-reader into a low-power status board. A tiny web page shows disk space, backup age and service health, with a timestamp that makes it obvious when the display has stopped updating.",
    detail: "An image generator on the server draws the entire dashboard in black and white. The reader wakes every few minutes to fetch a single picture, then goes back to sleep.\n\nThe clever part is a row of empty circles along the bottom. Each refresh fills the next circle, giving anyone passing by a quick way to tell whether the screen has changed.",
    age: 18
  },
  {
    id: "sail",
    source: "Apogee Kiteworks",
    icon: "orbit",
    category: "Space",
    title: "A shoebox satellite unfurls a 12-meter solar sail",
    summary: "Apogee Kiteworks has opened a reflective sail in orbit using four booms that uncoil like tape measures. The team will now track tiny changes in the satellite’s path to see how precisely sunlight can steer a craft this small.",
    detail: "A camera on the end of a short arm captured each corner as it moved into position. The flight team paused twice during deployment to let vibrations settle before releasing the next section.\n\nFor the first steering test, the craft will alternate between two sail angles. Comparing its path over several days should help the team separate the push of sunlight from atmospheric drag.",
    age: 26
  },
  {
    id: "diff",
    source: "r/programming",
    icon: "reddit",
    category: "Development",
    title: "What if code review started with the tests?",
    summary: "One team tried opening every review with the test changes, then asking readers to predict the implementation. Reviewers found several gaps in expected behavior early, though the approach worked poorly for changes that only moved code between files.",
    detail: "The team used a simple rule for a month. The reviewer wrote down one sentence describing the feature after reading the tests, then compared that sentence with the author’s description.\n\nA recurring mismatch involved empty results. Several changes covered a successful search and a failed request while leaving the behavior of an empty list up to the reader.",
    age: 39
  },
  {
    id: "window",
    source: "System Alerts",
    icon: "alert",
    category: "Maintenance",
    title: "Review the upcoming maintenance window",
    summary: "The demo build queue is scheduled for a 20-minute pause during routine maintenance. Two sample jobs overlap the window. Acknowledge this notice once you’ve reviewed the timing. The desk leaves the build queue and its existing schedule untouched.",
    detail: "In this scenario, running jobs finish before the pause begins. New builds wait in the queue until the sample workers return. The two affected jobs are a nightly package build and a documentation preview.\n\nThe acknowledgment is local to the mockup. It records that you reviewed the notice and has no effect on maintenance or delivery rules.",
    age: 55,
    ack: true
  },
  {
    id: "radio",
    source: "Juniper Vale Radio",
    icon: "signal",
    category: "Networks",
    title: "A pocket radio maps dead spots along a bike route",
    summary: "A battery-powered receiver records signal strength at fixed intervals as a rider moves through town. Back at home, a desktop app turns the readings into a coverage map and flags sections where several rides show the same drop.",
    detail: "The prototype clips under the handlebars and stores each reading on a memory card. A small light blinks when the device saves a point, so the rider can leave the phone in a pocket.\n\nThe next field trial will repeat one route in both directions. The team wants to know how much the rider’s body changes the readings when the antenna faces away from a transmitter.",
    age: 87
  },
  {
    id: "stencil",
    source: "Brassleaf Tools",
    icon: "code",
    category: "Open source",
    title: "A new debugger draws a map of waiting tasks",
    summary: "Brassleaf’s open-source debugger shows which tasks are running and which are waiting for a lock, timer or network response. Selecting a stalled task traces the chain of dependencies back to the first operation that still needs to finish.",
    detail: "The debugger records a short event trace and lays it out as a series of linked timelines. A developer can freeze the graph at any point and inspect the source location for each waiting task.\n\nAn example project follows a slow image export. The graph shows a single thumbnail request holding up the whole batch while most of the workers sit idle.",
    age: 135
  },
  {
    id: "costs",
    source: "Cirrus Yard",
    icon: "cloud",
    category: "Cloud",
    title: "Cloud storage estimates now include retrieval costs",
    summary: "Cirrus Yard added a restore simulator to its storage planner. Teams can compare the cost of retrieving a handful of files with the cost of rebuilding an entire archive, including the time each storage tier takes to release the data.",
    detail: "The planner starts with the number of objects and their average size. A timeline then separates the delay before retrieval begins from the time required to move files back to a working volume.\n\nIn the sample comparison, the cheapest monthly tier comes out ahead for occasional document recovery. A team that rehearses a full restore every month gets a different result.",
    age: 240
  },
  {
    id: "keyboard",
    source: "Hacker News",
    icon: "hn",
    category: "Hardware",
    title: "Building a keyboard that types through glass",
    summary: "A hobbyist mounted a pair of contact microphones beneath a glass panel and trained a small classifier to recognize taps. The prototype can distinguish a dozen virtual keys, though moving the panel to another desk changes how the taps sound.",
    detail: "The builder started with a printed keypad placed under the glass. Each tap sends a wave across the surface, reaching the two microphones at slightly different times and with a different mix of frequencies.\n\nSmall rubber feet helped isolate the panel from nearby movement. The latest experiment adds a short calibration routine so a new user can teach the device their tapping style.",
    age: 510
  },
  {
    id: "robot",
    source: "Aurora Labs",
    icon: "aurora",
    category: "Robotics",
    title: "A soft robot gripper learns when to let go",
    summary: "Aurora’s robotics group put flexible pressure sensors inside a three-finger gripper. The sensors can detect when a person starts to take an object, letting the robot ease its grip gradually as the weight shifts into the other hand.",
    detail: "The prototype passed a wooden block, an empty paper cup and a small cloth bag between a robot arm and a volunteer. Each object produced a different pattern of pressure across the fingers.\n\nThe team is now comparing a slow handoff with a quick one. The goal is to understand which pressure changes come from a person taking the object and which come from the object slipping.",
    age: 1020
  },
  {
    id: "maps",
    source: "r/selfhosted",
    icon: "reddit",
    category: "Home lab",
    title: "A weekend project puts offline maps on a tiny server",
    summary: "A small home server now serves neighborhood maps to any browser on the local network. The builder stores paths and street names as vector tiles, so visitors can zoom in and change the map style even when the internet is down.",
    detail: "The first version kept a separate image for each zoom level. Switching to vector tiles reduced the amount of duplicated data and made it easier to highlight footpaths or bicycle lanes on demand.\n\nThe next addition is a printed card with a local address and a simple legend. Guests can use it to find the map without installing an app.",
    age: 2400
  }
];

const incoming = [
  {
    id: "preview",
    source: "Hacker News",
    icon: "hn",
    category: "Developer tools",
    title: "Show HN: A live circuit simulator for the terminal",
    summary: "A new terminal tool draws small circuits with text characters and updates voltage readings as you change component values. The author designed it for quick experiments during electronics lessons, with examples that fit in a single terminal window.",
    detail: "A sample lesson starts with a battery and two resistors. A student can change either resistance and watch a marker move along a simple voltage scale beside the diagram.\n\nThe simulator saves each circuit as a short text file. That makes it easy to include examples in a lesson plan and show exactly what changed between two runs.",
    age: 0
  },
  {
    id: "capacity",
    source: "System Alerts",
    icon: "alert",
    category: "Storage",
    title: "Build cache reaches 95% of its storage limit",
    summary: "The simulated build cache has space for one more large job. Review the sample capacity report and acknowledge this alert. Recent build artifacts account for most of the growth, and the demo has left every file in place.",
    detail: "In the sample report, test images occupy more than half the volume. The latest build added a second set of images for a different processor architecture.\n\nAn acknowledgment marks the warning as seen on this desk. No cleanup runs, no files change and no message is sent to another system.",
    age: 0,
    urgent: true,
    ack: true
  },
  {
    id: "search",
    source: "r/programming",
    icon: "reddit",
    category: "Development",
    title: "How a team made code search work on a long flight",
    summary: "A developer packed a project’s symbol index into a small local file for offline use. The experiment grew into a search tool that follows references across several repositories and updates only the sections touched by a new commit.",
    detail: "The first version indexed definitions and stored a short excerpt for each result. A second pass added links between call sites and their targets, which made it possible to follow a request through several libraries.\n\nThe remaining challenge is generated code. A single rebuild can change thousands of lines, even when the functions that matter to readers have stayed the same.",
    age: 0
  },
  {
    id: "region",
    source: "Cirrus Yard",
    icon: "cloud",
    category: "Service status",
    title: "Cirrus Yard reports delays in its test region",
    summary: "New deployments in the sample cloud region are taking up to ten minutes longer than usual. Existing workloads continue to run normally. The provider has paused its rollout while engineers compare queue times across two groups of workers.",
    detail: "The delay first appeared in the stage that assigns a worker to a new deployment. The example status board shows ordinary response times for workloads that were already running.\n\nThe next simulated update will compare the oldest queued request with the median wait time. Those figures should show whether the backlog is shrinking across the region.",
    age: 0,
    urgent: true
  }
];
