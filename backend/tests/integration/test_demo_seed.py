"""Exercise the demo CLI and fixtures on an isolated SQLite database."""

import importlib
import sys
from collections import Counter
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from app.core.config import Settings
from app.core.security import verify_password
from app.models import Base

INIT_DIR = Path(__file__).resolve().parents[2] / "database" / "init"

with patch.object(sys, "path", [str(INIT_DIR), *sys.path]):
    demo = importlib.import_module("02_seed_demo")


@pytest.fixture
def demo_engine(tmp_path):
    engine = create_engine(f"sqlite:///{(tmp_path / 'demo.sqlite3').as_posix()}")
    with engine.begin() as connection:
        connection.exec_driver_sql("PRAGMA foreign_keys = ON")
        Base.metadata.create_all(connection)
    yield engine
    engine.dispose()


@pytest.mark.parametrize(
    ("app_env", "db_name", "argv", "message"),
    [
        ("production", "election_demo", ["--database", "election_demo"], "Explicitly set APP_ENV"),
        (None, "election_demo", ["--database", "election_demo"], "Explicitly set APP_ENV"),
        ("test", "election_demo", [], "the following arguments are required"),
        ("test", "other_demo", ["--database", "election_demo"], "must match DB_NAME"),
        ("development", "election", ["--database", "election"], "end in _demo"),
    ],
)
def test_demo_cli_rejects_unsafe_configuration(
    settings, app_env, db_name, argv, message, monkeypatch, capsys
):
    monkeypatch.delenv("APP_ENV", raising=False)
    config = settings.model_dump(exclude={"app_env", "db_name"})
    if app_env is not None:
        config["app_env"] = app_env
    seed_settings = Settings(_env_file=None, db_name=db_name, **config)
    monkeypatch.setattr(demo, "Settings", lambda: seed_settings)
    with patch.object(demo, "create_database_engine") as connect:
        with pytest.raises(SystemExit, match="2"):
            demo.main(argv)
        connect.assert_not_called()
    assert message in capsys.readouterr().err


def test_demo_seed_preserves_existing_accounts_and_prefixed_elections(demo_engine):
    with Session(demo_engine) as session, session.begin():
        account = demo.User(
            username=demo.ADMIN_USERNAME,
            display_name="Existing operator",
            password_hash="existing-hash",
            role="USER",
            status="DISABLED",
        )
        session.add(account)
        session.flush()
        now = demo.utc_now()
        session.add(
            demo.Election(
                title="[DEMO] Operator-managed election",
                position_title="Chair",
                created_by=account.id,
                status="OPEN",
                privacy_mode="FORCED_ANONYMOUS",
                starts_at=now - timedelta(days=1),
                ends_at=now + timedelta(days=1),
            )
        )
    with Session(demo_engine) as session, session.begin():
        with pytest.raises(RuntimeError, match="requires an empty database"):
            demo.seed(session)
        account = session.scalars(select(demo.User)).one()
        election = session.scalars(select(demo.Election)).one()
        assert (account.display_name, account.password_hash, account.role, account.status) == (
            "Existing operator",
            "existing-hash",
            "USER",
            "DISABLED",
        )
        assert election.title == "[DEMO] Operator-managed election"
        assert election.status == "OPEN"
        assert session.scalars(select(demo.AuditLog)).first() is None


def test_demo_cli_seeds_all_scenarios_once(demo_engine, settings, monkeypatch, capsys):
    seed_settings = settings.model_copy(update={"db_name": "election_demo"})
    monkeypatch.setattr(demo, "Settings", lambda: seed_settings)
    monkeypatch.setattr(demo, "create_database_engine", lambda _: demo_engine)
    argv = ["--database", "election_demo"]

    demo.main(argv)
    assert "Seeded elections:" in capsys.readouterr().out
    with Session(demo_engine) as session, session.begin():
        users = session.scalars(select(demo.User).order_by(demo.User.id)).all()
        assert len(users) == 26
        admin = users[0]
        admin_id = admin.id
        assert (admin.username, admin.role) == (demo.ADMIN_USERNAME, "ADMIN")
        assert verify_password(demo.ADMIN_PASSWORD, admin.password_hash)
        assert all(user.role == "USER" for user in users[1:])
        assert verify_password(demo.VOTER_PASSWORD, users[1].password_hash)
        marker = session.scalars(select(demo.AuditLog)).one()
        assert (marker.action, marker.actor_user_id) == (demo.SEED_ACTION, admin.id)
        elections = session.scalars(select(demo.Election).order_by(demo.Election.id)).all()
        assert len(elections) == 6
        election_ids = [election.id for election in elections]
        for election, scenario in zip(elections, demo.SCENARIOS, strict=True):
            assert election.title == f"{demo.TITLE_PREFIX} {scenario.title}"
            assert election.status == scenario.status
            assert (election.results_published_at is not None) == (
                scenario.published_days_ago is not None
            )
            ballots = session.scalars(
                select(demo.Ballot).where(demo.Ballot.election_id == election.id)
            ).all()
            assert len(ballots) == scenario.ballot_count
            assert all(ballot.is_anonymous and ballot.voter_id is None for ballot in ballots)
            candidates = session.scalars(
                select(demo.ElectionCandidate)
                .where(demo.ElectionCandidate.election_id == election.id)
                .order_by(demo.ElectionCandidate.display_order)
            ).all()
            assert tuple(candidate.name for candidate in candidates) == scenario.candidate_names
            totals = Counter(
                session.scalars(
                    select(demo.BallotChoice.candidate_id).where(
                        demo.BallotChoice.election_id == election.id
                    )
                )
            )
            assert tuple(totals[candidate.id] for candidate in candidates) == (
                scenario.vote_counts or (0,) * len(candidates)
            )
            participants = set(
                session.scalars(
                    select(demo.VoteParticipation.user_id).where(
                        demo.VoteParticipation.election_id == election.id
                    )
                )
            )
            roster = set(
                session.scalars(
                    select(demo.ElectionVoter.user_id).where(
                        demo.ElectionVoter.election_id == election.id
                    )
                )
            )
            assert len(roster) == scenario.roster_size
            assert len(participants) == len(ballots)
            assert participants <= roster
        # A rerun keeps edits and credentials as well as original IDs.
        admin.password_hash = "updated-hash"
        elections[0].title = "Edited demo title"

    demo.main(argv)
    assert "Existing data was preserved" in capsys.readouterr().out
    with Session(demo_engine) as session:
        assert (
            session.scalars(select(demo.Election.id).order_by(demo.Election.id)).all()
            == election_ids
        )
        assert session.get(demo.Election, election_ids[0]).title == "Edited demo title"
        assert (
            session.scalar(select(demo.User.password_hash).where(demo.User.id == admin_id))
            == "updated-hash"
        )
        assert len(session.scalars(select(demo.User.id)).all()) == 26
        assert len(session.scalars(select(demo.AuditLog.id)).all()) == 1
