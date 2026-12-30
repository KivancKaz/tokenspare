"""Optional local NVIDIA inventory. Only prints a memory snapshot."""
import subprocess


def main():
    try:
        result = subprocess.run(
            ["nvidia-smi", "--query-gpu=index,memory.free,memory.total,name",
             "--format=csv,noheader,nounits"],
            capture_output=True, text=True, check=True, timeout=5,
        )
        if not result.stdout.strip():
            raise ValueError
        for line in result.stdout.splitlines():
            index, free, total, name = line.split(",", 3)
            print(f"GPU {int(index)} · {name.strip()} · Free VRAM {int(free)} MiB of {int(total)} MiB")
    except (OSError, subprocess.SubprocessError, ValueError):
        print("No usable NVIDIA snapshot. Enter free VRAM manually.")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
