# Monitor

Administrators can see how much CPU, memory, processes and disk rcman's host, each
person and each workspace container use now, and how much of the disk is rcman's own,
on the **Monitor** page, under **Administration**. rcman collects these figures in the
background, in two rounds, each on an interval of its own, and the page shows the
latest it has, reading them again every few seconds while it is open. Each figure is
the one the last round read; the host's CPU and memory are also charted over time
(see [History](#history)).

## What is shown

Beside the page's title are **Intervals** and **Refresh**; on a phone the title is
not shown, and the two buttons sit under the top bar. rcman collects in two rounds,
**Usage** and **Disk**: the **Host** heading says when the **Usage** round last
collected, and the **Storage** heading when the **Disk** round did, each as a time of
day in your browser's time zone. A heading with no time is one whose round has not
collected yet. Under the title, a round whose last run failed says so, with what it failed with, and the figures stay those it last read.
When the page cannot reach rcman, it says so too, and keeps showing what it read
before.

- **History**: the host's CPU and memory over a span of time, charted (see
  [History](#history)).
- **Host**: the CPU in use, as a percent of one core, beside how many cores there
  are; the memory in use (the total less what is available) and the total; the
  processes running, threads counting; and, under **Filesystems**, each filesystem
  by the path of a folder on it: rcman's database, the host's root folder and
  Podman's storage, with what is used, its size and what is free. Folders on one
  filesystem share one line. Each line is the whole filesystem: what everything on
  it uses, the rest of the host's files among it, not only rcman's. rcman's own
  share is under **Storage**. The CPU, the memory and each filesystem are drawn as
  bars, filled by how much of every core, of the total memory and of the
  filesystem's size is in use, with the figures written over them; the bars are
  all as wide as the widest of their figures.
- **Storage**: what of the disk is rcman's own, by part, the largest first and any
  not read yet after them, and their total:
  - **Images**: the images rcman's Podman holds, each layer counted once however
    many images share it. It counts layers that belong to no image too, such as
    those a build or a load that was killed leaves, until rcman's check of Podman's
    storage removes them once they are old enough (see [the journal](journal.md)).
  - **Workspace volumes**: each workspace's volume and the volume at its `/tmp`.
  - **Shared**: the [space everyone shares](workspaces.md#shared).
  - **Other volumes**: every other volume of rcman's Podman, such as the one that
    holds a person's Claude sign-in and git folder.
  - **Claude Code versions**: the Claude Code versions rcman keeps for workspaces
    to run (see [Claude Code versions](claude-version.md#the-store-and-the-approved-version)).

  A part rcman has not read yet is **Not known**, and so is the total then.
- **Users**: a table of each person, by their address, with how many workspaces
  they have and what those use together: **CPU**, **Memory with swap**,
  **Processes** and **Disk**. A person's CPU, memory and processes are those of
  their slice (see [Limits](users.md#limits)), which holds their workspaces and any
  build of a repository's `devcontainer.json` they asked for.
- **Containers**: a table of each workspace, by its name, its owner and its state,
  with what its container uses, in the same columns. A workspace its person or an
  administrator stopped is shown as Stopped (see
  [Stopping and starting a workspace](workspaces.md#stopping-and-starting-a-workspace)). Its
  last column, **Speed (×)**, sets how far the workspace is slowed down, as on **All workspaces**
  (see [Stopping or slowing someone's workspace](users.md#stopping-or-slowing-someones-workspace)),
  for every workspace but one being deleted: what it was set to is said under the table's
  heading.
  The rows are sorted by **Memory with swap**, the largest first; choosing the heading
  of **CPU**, **Memory with swap**, **Processes** or **Disk** sorts by that column, the
  largest first, and choosing it again reverses it. Rows whose figure is **Not known**
  come last either way. The sort is kept in the page's address. Each of those four
  figures is drawn as a bar, filled by how much of its maximum is in use. For CPU,
  memory and processes the maximum is the container's limit, where its workspace or
  its person has one (the smaller of the two, see [Limits](users.md#limits)), and for CPU,
  where the workspace is slowed, the part of that, or of every core, its speed gives it; marked
  by a tick at the bar's end and named in what a screen reader reads of the bar;
  otherwise, and always for **Disk**, it is what the host has: every core, its total
  memory, the processes running on it, or the size of the filesystem of Podman's
  storage. A figure with no maximum known is written alone. Each column's bars are
  as wide as its widest text.

On a phone each table is a list, a row for each person or workspace, with neither
bars nor sorting.

A part whose scope is switched off says **Not collected**, with a link to the
**Service settings** page, where it is switched on again.

A workspace's disk is its volume, the volume at its `/tmp` and its container's own
layer, together. A person's disk is the sum over their workspaces; it is not known
when any of their workspaces' is not.

A figure rcman could not read is shown as **Not known**, never as zero. CPU is the
average since the round before, so the first round after rcman starts, or after a
scope is switched on, knows no CPU yet; nor does a round after a workspace started
or stopped.

## History

**History**, the first card, above **Host**, charts the host's CPU and memory over a
span of time that ends now: **CPU of all cores** and **Memory**, side by side, on a
phone one under the other. The CPU here is a percent of the whole machine, every core
counted, so a host whose every core is busy fills the chart; the **Host** card's CPU
is a percent of one core instead. The memory chart runs from none to the host's total
memory.

The span is chosen at the top of the card: **Live**, the default, **1 hour**,
**12 hours**, **24 hours**, **1 week** or **30 days**, and is kept in the page's
address. **Live** covers the same hour as **1 hour**, and is read again each time a
usage round collects, so it moves as the rounds come in; every other span stays as it
was read until another span is chosen.

Each chart draws the average as a line and the peak, the highest figure read, as a
lighter band above it. In **Live** and **1 hour** each point is one usage round's
reading, so the average and the peak are the same; in the longer spans each point
groups many readings. The chart's name is followed by the latest average, and the
times under it are in your browser's time zone. Where no reading was kept for a
while, because rcman was stopped, **Host** was not collected or the usage rounds
failed, the line breaks. A span in which nothing was collected says so.

Each usage round that collects **Host**, a round of **Refresh** among them, keeps the
host's reading in rcman's database; a round whose reading cannot be kept fails, as
any part of a usage round can. rcman keeps each reading as it is for `RAW_SECONDS`,
and in averages and peaks of `BUCKET_SECONDS` each for `HISTORY_SECONDS`, all in
`backend/rcman/monitor.py`; what is older is removed as new readings are kept. The
spans up to **24 hours** are drawn from the readings themselves, the longer ones from
those averages and peaks.

The card follows the **Host** scope: while **Host** is switched off it says
**Not collected**, as **Host** does, and no reading is kept. What was kept before
shows again once **Host** is switched on, as long as rcman still keeps it.

## The two rounds

- **Usage** reads CPU, memory and processes, of the host from its own files, and of
  people and containers with one request to rcman's user manager, and the host's
  filesystems, and keeps the host's reading for [History](#history). It costs little.
- **Disk** asks Podman once for the size of every container and volume, and once
  for which volume is at each workspace's `/tmp`. Podman walks every file of every
  volume to answer, so it costs more the more files there are, and runs less often:
  the layers of Docker Engine's and Podman's images in a workspace's volume are walked too.
  With **Storage** collected, it also asks Podman once for its summary of the disk
  it uses, the images' size among it, and adds up the files of the Claude Code
  versions; Podman walks every file of every volume for that summary too, so the
  volumes are walked twice a round. It runs only when people, containers or storage
  are collected. Its first run is one disk interval after rcman, as it starts, has
  brought its workspaces back. Each read that fails is tried once more at once, and
  one that worked is not read again; when one fails again, the last figures read
  stay, with the time they were read, and the failure is shown. One volume Podman
  cannot read fails the whole read, as files deleted while it runs can. Each of
  Podman's two reads is given a set time, `DISK_TIMEOUT` in
  `backend/rcman/runtime.py`, and is stopped when it outlasts it, so Podman's reads
  in a round end within twice `DISK_ATTEMPTS` (in `backend/rcman/monitor.py`) times
  that time. The walk of the Claude Code versions has no set time; it stops when
  rcman stops.

A round's figures are all of one run: when part of a usage round fails, such as the
request to the user manager, the host's figures stay as they were too. A failure
is also written to the [system journal](journal.md) when it starts, when its
reason changes and when it ends, not at every run.

## Refresh

**Refresh**, beside the page's title, collects every reading again at once: a
usage round and a disk round, whatever their intervals, each only when something
it collects is switched on. The button says **Refreshing…**, and cannot be pressed,
until both rounds are in, and the page then shows the new figures. It also says
**Refreshing…**, and cannot be pressed, while a timed round runs, since a press
would only join it. A round already
running, or already asked for, from this page or another administrator's, is
joined rather than started again, so there is never a second disk round at once;
an administrator who presses it as each round ends can still run the disk round
back to back, as costly each time as a timed one. A round that fails says so as a
timed round's failure does. Each press is recorded in the
[audit trail](audit.md) as `monitor.refresh`. The next timed round of each is then
due one interval after the refreshed one.

## Its settings

How often each round runs, and which of **Host**, **Users**, **Containers** and
**Storage** are collected, are set on the **Service settings** page (see
[Monitoring](service-settings.md#monitoring)); the two intervals are also set here.

**Intervals**, beside **Refresh**, opens the two intervals in seconds, filled with
those saved. **Save** there saves them as the Monitoring card on **Service
settings** does, the scopes left as they are, and closes them; **Saved.** then shows
beside the buttons until **Intervals** is opened again. **Cancel** closes them unsaved.
The page itself reads the figures again every few seconds whatever the intervals are.

## What it does not cover

- the history of anything but the host's CPU and memory: the host's processes and
  filesystems, people, containers and storage are shown only as the last round read
  them;
- containers that run inside a workspace, Podman's and Docker Engine's, as rows of their own:
  their CPU, memory and processes, Docker's daemons among them, count in their workspace's, and
  what they store in its volume or its `/tmp` counts in its disk;
- rcman's other containers: sign-in containers, builders, the check of a
  Claude Code version and the one that keeps the shared space;
- images, what is in the shared space, whoever put it there, and the volume that holds a
  person's Claude sign-in and git folder, in a person's disk; all are under **Storage**;
- in **Storage**, the workspace containers' own layers, what each container wrote
  outside its volumes, which are in each workspace's **Disk** in the **Containers**
  table instead;
- in **Storage**, rcman's database, its configuration and anything else of rcman's
  outside Podman's storage and the Claude Code versions, and which images, if any,
  could be removed;
- exact sizes: Podman gives sizes rounded, in decimal SI units, and the page rounds
  them further (`formatBytes` in [`frontend/src/format.ts`](../frontend/src/format.ts));
- disk figures newer than the last disk round.
