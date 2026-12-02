# The record and the lock the tools' commands keep in STATE, a folder of its user's alone, sourced
# by them: by podman, for root's nest, and by docker.sh, for each user's Docker daemon. It uses
# the sourcer's B, STATE and say.
# The variables it sets are me, inst and tries, the lock's, and, in its functions, s, p, t,
# holder, n, left, who, pid, users, mounts and rest. lock counts its tries on from tries as it
# finds it, so a sourcer that counts in tries itself sets it to 0 before it counts.

digits() { case "$1" in '' | *[!0-9]*) return 1 ;; esac }
ns_of() { $B stat -L -c %i "/proc/$1/ns/$2" 2>/dev/null; }
# A process's fields after its name, which may hold anything: $1 is its state.
stat_of() {
	s=$($B cat "/proc/$1/stat" 2>/dev/null) || return 1
	echo "${s##*) }"
}
start_of() {
	set -- $(stat_of "$1") || return 1
	echo "${20}"
}
# Whether "pid.start" is a process that runs: the pid with that start time, not a zombie.
alive() {
	p=${1%%.*}
	t=${1#*.}
	digits "$p" && digits "$t" || return 1
	set -- $(stat_of "$p") || return 1
	[ "$1" != Z ] && [ "${20}" = "$t" ]
}
# A real folder of root's that no one else may write into.
roots_alone() {
	[ -d "$1" ] && [ ! -L "$1" ] || return 1
	set -- $($B stat -c '%u %a' "$1")
	[ "$1" = 0 ] || return 1
	case "$2" in *[2367]? | *?[2367]) return 1 ;; esac
}

# The pid of the process the file $1 records, as <pid>.<start> and the inodes of its user and
# mount namespaces, if that process still runs, still has those namespaces, and they are not the
# caller's own: an inode number is given again once its namespace is gone.
recorded() {
	[ -f "$1" ] || return 1
	read -r who users mounts rest <"$1" || return 1
	pid=${who%%.*}
	digits "$pid" && digits "$users" && digits "$mounts" && [ -z "$rest" ] || return 1
	alive "$who" || return 1 # (refuses a stale or own record)
	[ "$users" != "$(ns_of $$ user)" ] && [ "$mounts" != "$(ns_of $$ mnt)" ] || return 1 # (refuses a stale or own record)
	[ "$(ns_of "$pid" user)" = "$users" ] && [ "$(ns_of "$pid" mnt)" = "$mounts" ] || return 1
	echo "$pid"
}

# The lock: STATE/lock is a link to a folder of the instance, lock.<pid>.<start> of the process
# that made it, made in one step. A holder that is gone is followed by one claim in the folder,
# claim.<n> a link naming its claimer as <pid>.<start>, also made in one step, so one claimer
# alone follows each holder; a claim counts only while STATE/lock still names that folder.
# Only the holder removes the link, so no one makes another meanwhile. Each link is made with -n:
# ln would otherwise follow STATE/lock to its folder and make the new link inside it. Every try
# that does not take the lock waits a little, and there are so many tries: lock's $1, after
# which it says that $2, what the holder does, is done by the holder's process, and exits.
me=
inst=
tries=0
# One more try for the holder $1, of the $2 tries there are; $3 is what the holder does.
again() {
	tries=$((tries + 1))
	if [ "$tries" -ge "$2" ]; then
		say "$3 by process ${1%%.*}, which has not finished"
		exit 125
	fi
	$B usleep 50000
}
# The last holder of the instance folder $1, in $holder: its maker, or its last claimer, whose
# claim is claim.$n (none: n is 0). A claim is made only as the one after the holder found gone.
holder_of() {
	holder=${1##*/lock.}
	n=0
	while [ -L "$1/claim.$((n + 1))" ]; do
		n=$((n + 1))
		holder=$($B readlink "$1/claim.$n")
	done
}
lock() {
	me="$$.$(start_of $$)"
	while :; do
		$B mkdir -p "$STATE/lock.$me"
		if $B ln -sn "lock.$me" "$STATE/lock" 2>/dev/null; then
			inst="lock.$me"
			return 0
		fi
		if ! inst=$($B readlink "$STATE/lock" 2>/dev/null); then
			again "" "$1" "$2" # let go meanwhile
			continue
		fi
		case "$inst" in
		lock.*) ;;
		*)
			say "$STATE/lock is not a lock of this program's"
			exit 125
			;;
		esac
		holder_of "$STATE/$inst"
		if ! alive "$holder"; then
			# a folder its maker linked and did not make before it went is made for the claim
			$B mkdir -p "$STATE/$inst" # (claim's folder)
			if $B ln -sn "$me" "$STATE/$inst/claim.$((n + 1))" 2>/dev/null &&
				[ "$($B readlink "$STATE/lock" 2>/dev/null)" = "$inst" ]; then
				[ "$inst" = "lock.$me" ] || $B rmdir "$STATE/lock.$me" 2>/dev/null
				return 0
			fi
		fi
		again "$holder" "$1" "$2"
	done
}
# Let go: first, while the lock is still held, so that no other folder can be the one STATE/lock
# names, the folders of instances never linked whose last holder is gone; then the link, then
# the instance's own folder.
unlock() {
	for left in "$STATE"/lock.*; do
		[ -d "$left" ] && [ "${left##*/}" != "$inst" ] || continue
		holder_of "$left"
		alive "$holder" || $B rm -rf "$left"
	done
	$B rm -f "$STATE/lock"
	$B rm -rf "$STATE/$inst"
}
