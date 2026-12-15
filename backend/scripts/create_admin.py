import argparse
from getpass import getpass

from app.db.session import database_engine
from app.repositories import audit
from app.services.authentication import create_account


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--email", required=True)
    parser.add_argument("--name", required=True)
    args = parser.parse_args()
    password = getpass("Administrator password: ")
    if password != getpass("Confirm password: "):
        parser.error("Passwords do not match")
    engine = database_engine()
    try:
        with engine.begin() as conn:
            account = create_account(conn, args.email, args.name.strip(), "Administrator", password)
            audit(conn, "administrator_created", account["id"])
        print(account["id"])
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
