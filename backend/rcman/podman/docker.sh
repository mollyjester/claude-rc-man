# Docker Engine in an rcman workspace: docker where the image has it, sourced by the tools'
# podman (the wrapper) when it is called as docker and the image has /usr/bin/dockerd,
# /usr/bin/docker and /usr/bin/rootlesskit. docker_engine runs Docker's CLI against the caller's
# own daemon, and starts that daemon first where none runs: rootless, in RootlessKit, which
# makes its user, mount and network namespaces from the ids the workspace already has, handed to
# the container's init so that no server, terminal or command it was started by ends it. It is
# started on first use alone, never at a container's start; a DOCKER_HOST or DOCKER_CONTEXT the
# caller set names the daemon used (the context "default" names none), and then none is
# started.
#
# Each user's daemon has a state folder, STATE while it is started: root's in the tmpfs of root's
# alone every workspace has (the wrapper's STATE, rcman/runtime.py ROOT_PODMAN_STATE), empty at
# every start; another's TMP/rcman-docker-<uid>, theirs alone. It holds the record of the daemon,
# RootlessKit's parent's <pid>.<start> (DOCKER_RECORD), the lock under which it is started
# (state.sh), RootlessKit's state, dockerd's exec root and pidfile, and the socket. Its data
# root is root's DOCKER_ROOT_DATA (rcman/runtime.py DOCKER_ROOT_DATA) and another's Docker's
# rootless default under their HOME: on the workspace's volume, in the folders the Files tab
# does not list, and never in the work folder; dockerd's log is there too (DOCKER_LOG).
#
# It uses its sourcer's B, HERE, DOCKERD, DOCKER, ROOTLESSKIT, STATE and say - the wrapper's,
# or daemons.sh's, which ends the daemons and uses no more than B, HERE, ROOTLESSKIT, STATE and
# say - and state.sh's functions, which it sources. The variables it sets are those below, uid,
# dstate, data, sock, who, waited, asked, now, rest, kind, f and tries, and state.sh's.
. "$HERE/state.sh"

DOCKER_ROOT_DATA=/rcman/containers/docker
TMP=/tmp
# Where root's subordinate ids are written, and the maps of the workspace they are derived from.
ETC=/etc
MAPS=/proc/self
DOCKER_RECORD=rootlesskit
DOCKER_LOG=rcman-dockerd.log
# The daemon's whole environment but HOME, the caller's, and XDG_RUNTIME_DIR, its state folder.
DOCKER_PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
# The looks, a twentieth of a second apart, at a daemon being started before it is given up,
# and the tries at the lock of another's start, which outlast them. A look that asks the daemon
# itself waits for its answer DOCKER_ASK_SECONDS at most, killed DOCKER_ASK_KILL_SECONDS after
# that if it is still there, and counts as the looks the time it took would take, so that the
# whole wait stays within DOCKER_READY_TRIES looks.
DOCKER_READY_TRIES=1200
DOCKER_ASK_SECONDS=5
DOCKER_ASK_KILL_SECONDS=1
DOCKER_LOCK_TRIES=2400
# What dockerd runs in RootlessKit's namespaces: the copied-up /run keeps nothing of a Docker of
# the caller's own, and then dockerd. $0 is the busybox.
DOCKER_CLEAR='$0 rm -f /run/docker /run/containerd /run/xtables.lock; exec "$@"'
# The starter, run by the busybox's shell ($0) in a session of its own: it records its own pid
# and start time in $1, which every exec after keeps, and becomes the rest of its arguments,
# from /, with its output appended to the log $2.
DOCKER_LAUNCH='record=$1 log=$2
shift 2
cd / || exit 1
start() { set -- $1; echo "${20}"; }
s=$($0 cat /proc/$$/stat) || exit 1
echo "$$.$(start "${s##*) }")" >"$record.new" && $0 mv -f "$record.new" "$record" || exit 1
exec "$@" </dev/null >>"$log" 2>&1'

# The state folder and data root of the user $1, in dstate and data.
docker_where() {
	if [ "$1" = 0 ]; then
		dstate=$STATE/docker
		data=$DOCKER_ROOT_DATA
	else
		dstate=$TMP/rcman-docker-$1
		data=$HOME/.local/share/docker
	fi
}

# A real folder of the user $2's that no one else has any access to, as the launcher makes it.
users_alone() {
	[ -d "$1" ] && [ ! -L "$1" ] || return 1
	set -- $($B stat -c '%u %a' "$1") "$2"
	[ "$1" = "$3" ] || return 1
	case "$2" in *00) ;; *) return 1 ;; esac
}

# The lines <name>:<first>:<count> of every id the map file $2 maps but $1's own, 0.
subids() {
	$B awk -v name="$1" '{ lo = $1; hi = $1 + $3
		if (lo == 0) lo = 1
		if (hi > lo) print name ":" lo ":" hi - lo }' "$2"
}

# Root's subordinate ids, which RootlessKit needs, derived from the workspace's own maps and
# written where root has none: every id the workspace maps but root's own.
root_subids() {
	for kind in uid gid; do
		f=$ETC/sub$kind
		$B grep -q -e '^root:' -e '^0:' "$f" 2>/dev/null && continue
		if [ -s "$f" ] && [ -n "$($B tail -c 1 "$f")" ]; then
			echo >>"$f" || return 1
		fi
		subids root "$MAPS/${kind}_map" >>"$f" || return 1
	done
}

# Whether the record $1 names a RootlessKit that runs: the process with that start time, by name.
rootlesskit_runs() {
	alive "$1" && [ "$($B cat "/proc/${1%%.*}/comm" 2>/dev/null)" = "${ROOTLESSKIT##*/}" ]
}

# Whether the daemon of the state folder dstate runs: its record names a RootlessKit that runs.
docker_runs() {
	[ -f "$dstate/$DOCKER_RECORD" ] && read -r who <"$dstate/$DOCKER_RECORD" &&
		rootlesskit_runs "$who"
}

# Start the daemon of the user $1: what an earlier one left cleared, root's subordinate ids, and
# RootlessKit with dockerd double-forked to the container's init.
docker_start() {
	$B rm -rf "$dstate/rk" "$dstate/exec" "$dstate/$DOCKER_RECORD" "$dstate/dockerd.pid" \
		"$sock" || return 1
	if [ "$1" = 0 ] && ! root_subids; then
		say "root's subordinate ids could not be written to $ETC/subuid and $ETC/subgid"
		return 1
	fi
	$B mkdir -p "$data" && : >"$data/$DOCKER_LOG" || {
		say "Docker's data root $data could not be made"
		return 1
	}
	(
		$B setsid $B sh -c "$DOCKER_LAUNCH" "$B" "$dstate/$DOCKER_RECORD" "$data/$DOCKER_LOG" \
			$B env -i PATH="$DOCKER_PATH" HOME="$HOME" XDG_RUNTIME_DIR="$dstate" \
			"$ROOTLESSKIT" --state-dir="$dstate/rk" --net=pasta --mtu=65520 \
			--port-driver=implicit --disable-host-loopback --copy-up=/etc --copy-up=/run \
			--propagation=rslave \
			$B sh -c "$DOCKER_CLEAR" "$B" "$DOCKERD" --data-root="$data" \
			--exec-root="$dstate/exec" --pidfile="$dstate/dockerd.pid" --host="unix://$sock" \
			--add-runtime=crun=/usr/bin/crun --default-runtime=crun \
			</dev/null >/dev/null 2>&1 &
	)
}

# The time since the machine started, in hundredths of a second, in now.
hundredths() {
	read -r now rest </proc/uptime
	now=${now%.*}${now#*.}
	now=${now#"${now%%[!0]*}"}
	now=${now:-0}
}

# Whether the daemon answers, once its socket is there, which dockerd makes before it has
# started: its log says it listens, or, where its log level leaves that out, it answers when it
# is asked; an ask that is not answered counts in waited the looks the time it took would take.
docker_answers() {
	[ -S "$sock" ] || return 1
	$B grep -q 'API listen on' "$data/$DOCKER_LOG" 2>/dev/null && return 0
	hundredths
	asked=$now
	$B timeout -k "$DOCKER_ASK_KILL_SECONDS" "$DOCKER_ASK_SECONDS" \
		"$DOCKER" --host "unix://$sock" version >/dev/null 2>&1 && return 0
	hundredths
	waited=$((waited + (now - asked) / 5))
	return 1
}

# Wait for the daemon to answer, as long as the record that is written names a process that
# runs, for DOCKER_READY_TRIES looks at most.
docker_ready() {
	waited=0
	until docker_answers; do
		if [ -f "$dstate/$DOCKER_RECORD" ] && read -r who <"$dstate/$DOCKER_RECORD" &&
			! alive "$who"; then
			return 1
		fi
		waited=$((waited + 1))
		[ "$waited" -lt "$DOCKER_READY_TRIES" ] || return 1
		$B usleep 50000
	done
}

# What a daemon that did not start left in its log, and what it needs; one that still runs is
# ended.
docker_failed() {
	if [ -f "$dstate/$DOCKER_RECORD" ] && read -r who <"$dstate/$DOCKER_RECORD" && alive "$who"; then
		kill -TERM "${who%%.*}" 2>/dev/null
	fi
	say "Docker Engine did not start; the last lines of its log, $data/$DOCKER_LOG:"
	$B tail -n 20 "$data/$DOCKER_LOG" >&2
	say "it needs subordinate ids among this workspace's ids for a user who is not root" \
		"(/etc/subuid and /etc/subgid), newuidmap and newgidmap with their file capabilities," \
		"crun, and a workspace made since Docker Engine was supported: rebuild it otherwise"
}

docker_engine() {
	if [ -n "${DOCKER_HOST-}" ] ||
		{ [ -n "${DOCKER_CONTEXT-}" ] && [ "$DOCKER_CONTEXT" != default ]; }; then
		exec "$DOCKER" "$@"
	fi
	uid=$($B id -u)
	if [ -z "${HOME-}" ]; then
		say "HOME is not set; Docker Engine is started with the caller's HOME"
		exit 125
	fi
	docker_where "$uid"
	if [ "$uid" = 0 ]; then
		# STATE is a tmpfs rcman mounts in every workspace it makes, which no one can rename away.
		if ! $B awk -v p="$STATE" '$5 == p { found = 1 } END { exit !found }' /proc/self/mountinfo; then
			say "this workspace was made before containers were supported; make a new workspace"
			exit 125
		fi
		$B mkdir -p -m 700 "$dstate" 2>/dev/null
		if ! roots_alone "$STATE" || ! roots_alone "$dstate"; then
			say "$dstate is not a folder of root's alone; root's Docker does not run with it"
			exit 125
		fi
	else
		$B mkdir -m 700 "$dstate" 2>/dev/null
		if ! users_alone "$dstate" "$uid"; then
			say "$dstate is not a folder of yours alone, or is a link; Docker does not run with it"
			exit 125
		fi
	fi
	sock=$dstate/docker.sock
	if ! docker_runs || [ ! -S "$sock" ]; then
		STATE=$dstate
		tries=0
		lock "$DOCKER_LOCK_TRIES" "Docker Engine is being started"
		if ! docker_runs && ! docker_start "$uid"; then
			unlock
			exit 125
		fi
		if ! docker_ready; then
			docker_failed
			unlock
			exit 125
		fi
		unlock
	fi
	export DOCKER_HOST="unix://$sock"
	exec "$DOCKER" "$@"
}
