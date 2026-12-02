"""Seed deterministic demo accounts and elections for the identity/roster/results workflow.

Run against an empty, disposable development database, after creating the schema:

    uv run python database/init/02_seed_demo.py --database election_demo

The database name must match DB_NAME, end in _demo, and be configured with
APP_ENV=development or APP_ENV=test. After a successful run, later runs leave
the existing contents intact.

The six seeded elections map one-to-one onto the manual acceptance steps in
``frontend/HANDOFF_C_CN.md`` section 7.4, so every state the roster page and the
results page can show has real data behind it.
"""

from __future__ import annotations

import argparse
import sys
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from pathlib import Path

# Preserve direct execution: python database/init/02_seed_demo.py.
sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from sqlalchemy import select  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from app.core.config import Settings  # noqa: E402
from app.core.security import hash_password  # noqa: E402
from app.db.session import create_database_engine, create_session_factory  # noqa: E402
from app.models.entities import (  # noqa: E402
    AuditLog,
    Ballot,
    BallotChoice,
    Election,
    ElectionCandidate,
    ElectionVoter,
    User,
    VoteParticipation,
)

TITLE_PREFIX = "[DEMO]"
SEED_ACTION = "DEMO_SEED_INITIALIZED"
SEED_RESOURCE_TYPE = "DEMO_DATA"
ADMIN_USERNAME = "demo_admin"
VOTER_USERNAME_PREFIX = "demo_voter"
ADMIN_PASSWORD = "Admin1234"
VOTER_PASSWORD = "Voter1234"

VOTER_NAMES = (
    "Alex Morgan",
    "Bianca Rossi",
    "Chen Wei",
    "Daniel Okafor",
    "Elena Petrova",
    "Farid Haddad",
    "Grace Mwangi",
    "Hiroshi Tanaka",
    "Ines Ferreira",
    "Jonas Weber",
    "Kavya Rao",
    "Lucas Almeida",
    "Maya Rosenberg",
    "Noah Lindqvist",
    "Olivia Grant",
    "Pavel Novak",
    "Quinn Sullivan",
    "Rania Aziz",
    "Sofia Marino",
    "Tobias Kruger",
    "Uma Patel",
    "Victor Ilunga",
    "Wen Li",
    "Xavier Dubois",
    "Yara Saleh",
)


@dataclass(frozen=True)
class Scenario:
    """One seeded election and the vote counts it must produce."""

    title: str
    position: str
    description: str
    status: str
    starts_in_days: int
    ends_in_days: int
    published_days_ago: int | None
    candidate_names: tuple[str, ...]
    roster_size: int
    vote_counts: tuple[int, ...]

    @property
    def ballot_count(self) -> int:
        return sum(self.vote_counts)

    @property
    def expected_outcome(self) -> str:
        if self.status != "CLOSED":
            return "results page shows 'Voting has not closed' and requests nothing"
        if self.published_days_ago is None:
            return "administrator preview only; a voter sees 'Results are not published'"
        if not self.vote_counts or self.ballot_count == 0:
            return "published, 'No votes cast', no winner"
        ranked = sorted(self.vote_counts, reverse=True)
        if len(ranked) > 1 and ranked[0] == ranked[1]:
            return "published tie, no winner declared"
        return "published, one clear winner"


SCENARIOS: tuple[Scenario, ...] = (
    Scenario(
        title="Student Council 2026 (draft)",
        position="Student Council Seat",
        description="Draft election used to exercise roster add and remove.",
        status="DRAFT",
        starts_in_days=7,
        ends_in_days=14,
        published_days_ago=None,
        candidate_names=("Avery Chen", "Sam Lee"),
        roster_size=3,
        vote_counts=(),
    ),
    Scenario(
        title="Faculty Representative 2026 (open)",
        position="Faculty Representative",
        description="Open election inside its voting window; counts stay hidden.",
        status="OPEN",
        starts_in_days=-1,
        ends_in_days=6,
        published_days_ago=None,
        candidate_names=("Jordan Reed", "Priya Nair", "Marco Silva"),
        roster_size=25,
        vote_counts=(3, 2, 1),
    ),
    Scenario(
        title="Budget Committee 2026 (closed, not published)",
        position="Budget Committee Member",
        description="Closed and counted, but the result is not published yet.",
        status="CLOSED",
        starts_in_days=-10,
        ends_in_days=-3,
        published_days_ago=None,
        candidate_names=("Dana Whitfield", "Owen Park"),
        roster_size=25,
        vote_counts=(8, 4),
    ),
    Scenario(
        title="Staff Council 2026 (published)",
        position="Staff Council Seat",
        description="Finished election with a single clear winner.",
        status="CLOSED",
        starts_in_days=-20,
        ends_in_days=-6,
        published_days_ago=2,
        candidate_names=("Riley Bennett", "Tomas Ortega", "Mei Lin"),
        roster_size=25,
        vote_counts=(13, 5, 2),
    ),
    Scenario(
        title="Neighborhood Association 2026 (tie)",
        position="Association Chair",
        description="Finished election whose two leaders tie, so nobody is elected.",
        status="CLOSED",
        starts_in_days=-15,
        ends_in_days=-5,
        published_days_ago=3,
        candidate_names=("Casey Kim", "Robin Haddad"),
        roster_size=25,
        vote_counts=(5, 5),
    ),
    Scenario(
        title="Archive Committee 2026 (no votes)",
        position="Archive Committee Member",
        description="Finished election with an empty ballot box.",
        status="CLOSED",
        starts_in_days=-30,
        ends_in_days=-9,
        published_days_ago=4,
        candidate_names=("Erin Walsh", "Devon Achebe"),
        roster_size=25,
        vote_counts=(),
    ),
)


def utc_now() -> datetime:
    """Naive UTC matches how the application stores DateTime columns in MySQL."""
    return datetime.now(UTC).replace(tzinfo=None, microsecond=0)


def seed_users(session: Session) -> tuple[User, list[User]]:
    """Create the administrator and the voter pool with ADR-009 valid passwords."""
    admin = User(
        username=ADMIN_USERNAME,
        display_name="Election Administrator",
        role="ADMIN",
        password_hash=hash_password(ADMIN_PASSWORD),
    )
    voter_hash = hash_password(VOTER_PASSWORD)
    voters = [
        User(
            username=f"{VOTER_USERNAME_PREFIX}{index:02d}",
            display_name=display_name,
            role="USER",
            password_hash=voter_hash,
        )
        for index, display_name in enumerate(VOTER_NAMES, start=1)
    ]
    session.add_all([admin, *voters])
    session.flush()
    return admin, voters


def seed_scenario(
    session: Session,
    scenario: Scenario,
    admin: User,
    voters: list[User],
    now: datetime,
) -> tuple[str, int, int, int]:
    """Insert one election with its candidates, roster, ballots and participation."""
    starts_at = now + timedelta(days=scenario.starts_in_days)
    ends_at = now + timedelta(days=scenario.ends_in_days)
    published_at = (
        None
        if scenario.published_days_ago is None
        else now - timedelta(days=scenario.published_days_ago)
    )
    election = Election(
        title=f"{TITLE_PREFIX} {scenario.title}",
        position_title=scenario.position,
        description=scenario.description,
        created_by=admin.id,
        status=scenario.status,
        privacy_mode="FORCED_ANONYMOUS",
        starts_at=starts_at,
        ends_at=ends_at,
        results_published_at=published_at,
    )
    session.add(election)
    session.flush()

    candidates = []
    for order, name in enumerate(scenario.candidate_names):
        candidate = ElectionCandidate(
            election_id=election.id,
            name=name,
            description=f"{name} is standing for {scenario.position}.",
            display_order=order,
        )
        session.add(candidate)
        candidates.append(candidate)
    session.flush()

    roster = voters[: scenario.roster_size]
    for voter in roster:
        session.add(ElectionVoter(election_id=election.id, user_id=voter.id, vote_quota=1))
    session.flush()

    # One anonymous ballot per counted vote; identity is recorded only as turnout.
    choices = [
        candidate_index
        for candidate_index, total in enumerate(scenario.vote_counts)
        for _ in range(total)
    ]
    voted_at = starts_at + timedelta(hours=6)
    for offset, candidate_index in enumerate(choices):
        ballot = Ballot(
            election_id=election.id,
            voter_id=None,
            is_anonymous=True,
            submitted_at=voted_at,
        )
        session.add(ballot)
        session.flush()
        session.add(
            BallotChoice(
                election_id=election.id,
                ballot_id=ballot.id,
                candidate_id=candidates[candidate_index].id,
            )
        )
        session.add(
            VoteParticipation(
                election_id=election.id,
                user_id=roster[offset].id,
                vote_sequence=1,
                voted_at=voted_at,
            )
        )
    return election.title, election.id, len(candidates), len(choices)


def seed(session: Session) -> list[tuple[str, int, int, int, Scenario]]:
    """Initialize an empty database once, with an audit record in the same transaction."""
    # The locking read serializes the emptiness check with inserts on MySQL.
    existing_user = session.scalar(select(User.id).order_by(User.id).limit(1).with_for_update())
    initialized = session.scalar(
        select(AuditLog.id)
        .where(AuditLog.action == SEED_ACTION, AuditLog.resource_type == SEED_RESOURCE_TYPE)
        .limit(1)
    )
    if initialized is not None:
        return []
    # Every election has a creator. Also reject audit data that can outlive its users.
    if existing_user is not None or session.scalar(select(AuditLog.id).limit(1)) is not None:
        raise RuntimeError("Demo seeding requires an empty database. Existing data was preserved.")

    now = utc_now()
    admin, voters = seed_users(session)
    seeded = []
    for scenario in SCENARIOS:
        title, election_id, candidate_total, ballot_total = seed_scenario(
            session, scenario, admin, voters, now
        )
        seeded.append((title, election_id, candidate_total, ballot_total, scenario))
    session.add(
        AuditLog(
            actor_user_id=admin.id,
            action=SEED_ACTION,
            resource_type=SEED_RESOURCE_TYPE,
        )
    )
    return seeded


def report(seeded: list[tuple[str, int, int, int, Scenario]]) -> None:
    if not seeded:
        print("Demo data was already initialized. Existing data was preserved.")
        return

    print("")
    print("Demo accounts (sign-in details are in frontend/HANDOFF_C_CN.md):")
    print(f"  ADMIN  {ADMIN_USERNAME}")
    print(
        f"  USER   {VOTER_USERNAME_PREFIX}01 through {VOTER_USERNAME_PREFIX}{len(VOTER_NAMES):02d}"
    )
    print("")
    print("Seeded elections:")
    for title, election_id, candidates, ballots, scenario in seeded:
        print(f"  [{election_id}] {title}")
        print(
            f"        status={scenario.status} candidates={candidates} "
            f"ballots={ballots} roster={scenario.roster_size}"
        )
        print(f"        expect: {scenario.expected_outcome}")
    print("")
    print("Open /elections as the administrator, then /elections/<id>/voters and")
    print("/elections/<id>/results for each id above.")


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, help="Confirm the disposable DB_NAME.")
    database = parser.parse_args(argv).database
    settings = Settings()
    if "app_env" not in settings.model_fields_set or settings.app_env not in {
        "development",
        "test",
    }:
        parser.error("Explicitly set APP_ENV to development or test before seeding demo data.")
    if database != settings.db_name or not database.endswith("_demo"):
        parser.error("--database must match DB_NAME and end in _demo.")

    engine = create_database_engine(settings)
    try:
        with create_session_factory(engine).begin() as session:
            seeded = seed(session)
    finally:
        engine.dispose()

    report(seeded)


if __name__ == "__main__":
    main()
