# Docker Engine's daemons in an rcman workspace, ended: run by rcman as `daemons.sh stop`, by the
# mounted busybox's shell and as the container's root (rcman/runtime.py stop_daemons), before a
# Stop stops the container and before a Rebuild discards it, so that each daemon stops its
# containers, their TERM handlers run, before the container goes. The installer writes it beside
# the wrapper (installer/install.py ensure_podman_tools); it is on no PATH, and nothing but a
# workspace's Stop and Rebuild runs it.
#
# A daemon is found by docker.sh's record of it: RootlessKit's parent's <pid>.<start>, counted
# while that process runs with that start time and is named rootlesskit (rootlesskit_runs). The
# records are looked for in root's state folder, STATE/docker, where STATE and it are folders of
# root's alone and not links, and then in each TMP/rcman-docker-<uid> that is a real folder of
# its owner's alone. A record there is a user's to write: it is read only where it is a file and
# not a link, DAEMONS_READ_BYTES of it at most and within DAEMONS_READ_SECONDS, so that a record
# planted to hold the reading up holds up no other daemon's stop. Each daemon is sent SIGTERM as
# soon as it is found, root's first, which ends Docker cleanly: dockerd stops its containers
# within its shutdown timeout, and RootlessKit ends after it. Then it waits for every one to end,
# looking a twentieth of a second apart, for DAEMONS_STOP_HUNDREDTHS hundredths of a second at
# most, as /proc/uptime counts them: longer than dockerd's default shutdown timeout, and shorter
# than the time rcman gives it (rcman/runtime.py DAEMONS_STOP_SECONDS). It exits 0 once none it
# signalled runs, 1 when one still does, and 2 for anything but stop.
#
# It sets docker.sh's B, HERE, ROOTLESSKIT, STATE and say, and the variables found, uid and
# until, and docker.sh's and state.sh's.
B=/opt/rcman/bin/busybox
HERE=/opt/rcman/podman
STATE=/run/rcman-podman
ROOTLESSKIT=/usr/bin/rootlesskit
DAEMONS_STOP_HUNDREDTHS=2500
DAEMONS_READ_BYTES=64
DAEMONS_READ_SECONDS=1
say() { echo "daemons.sh: $*" >&2; }
. "$HERE/docker.sh"

# The daemon of the state folder dstate, if it runs, sent SIGTERM and added to found.
daemon_ended() {
	[ -f "$dstate/$DOCKER_RECORD" ] && [ ! -L "$dstate/$DOCKER_RECORD" ] || return 0
	who=$($B timeout "$DAEMONS_READ_SECONDS" $B head -c "$DAEMONS_READ_BYTES" \
		"$dstate/$DOCKER_RECORD" 2>/dev/null) || return 0
	who=${who%%[!0-9.]*}
	rootlesskit_runs "$who" || return 0
	kill -TERM "${who%%.*}" 2>/dev/null
	found="$found $who"
}

daemons_stop() {
	hundredths
	until=$((now + DAEMONS_STOP_HUNDREDTHS))
	found=
	docker_where 0
	if roots_alone "$STATE" && roots_alone "$dstate"; then
		daemon_ended
	fi
	for dstate in "$TMP"/rcman-docker-*; do
		uid=${dstate##*/rcman-docker-}
		digits "$uid" && users_alone "$dstate" "$uid" && daemon_ended
	done
	for who in $found; do
		while alive "$who"; do
			hundredths
			if [ "$now" -ge "$until" ]; then
				say "Docker's daemon, process ${who%%.*}, did not end in time"
				return 1
			fi
			$B usleep 50000
		done
	done
}

case "${1-}" in
stop) daemons_stop ;;
*)
	say "usage: daemons.sh stop"
	exit 2
	;;
esac
