import json
import os
import subprocess
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import uuid4


def main():
    token = os.environ.pop("STUDIO_CI_RUNNER_TOKEN")
    request = Request(
        "https://api.github.com/repos/excloo/studio-ci/actions/runners/generate-jitconfig",
        data=json.dumps(
            {
                "name": f"mercury-studio-{uuid4().hex}",
                "runner_group_id": 1,
                "labels": ["studio-browser"],
                "work_folder": "_work",
            }
        ).encode(),
        headers={
            "Accept": "application/vnd.github+json",
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "X-GitHub-Api-Version": "2026-03-10",
        },
        method="POST",
    )
    try:
        with urlopen(request, timeout=30) as response:
            configuration = json.load(response)["encoded_jit_config"]
    except HTTPError as error:
        raise SystemExit(
            f"Studio runner registration returned HTTP {error.code}"
        ) from None
    except (URLError, TimeoutError, ValueError, KeyError):
        raise SystemExit("Could not obtain Studio runner registration") from None
    result = subprocess.run(
        ["/usr/bin/podman", "secret", "create", "--replace", "studio-ci-jit", "-"],
        input=configuration,
        text=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        check=False,
    )
    if result.returncode:
        raise SystemExit("Could not store Studio runner registration in Podman")


if __name__ == "__main__":
    main()
